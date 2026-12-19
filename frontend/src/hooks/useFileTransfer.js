import { useState, useEffect, useRef, useCallback } from 'react';
import { useDispatch } from 'react-redux';
import {
  addFiles,
  updateTransferProgress,
  updateTransferStatus,
  resetFileTransfer,
  removeFile,
} from '../redux/slices/transferSlice';
import { addLog } from '../redux/slices/roomSlice';
import webrtcService from '../services/webRTC';
import { storageService } from '../services/storage';
import {
  CHUNK_SIZE,
  encodeChunkPacket,
  decodeChunkPacket,
  mergeChunks,
  downloadBlob,
} from '../services/chunking';
import {
  createFolderZip,
  extractDroppedItems,
  groupFolderInputFiles,
} from '../services/zip';
import { store } from '../redux/store';

const FLUSH_THRESHOLD_BYTES = 5 * 1024 * 1024;

export const useFileTransfer = () => {
  const dispatch = useDispatch();
  const [selectedFiles, setSelectedFiles] = useState([]);
  const [preparingFolder, setPreparingFolder] = useState(null);
  const selectedFilesRef = useRef([]);

  // Per-file receiving state keyed by fileId so multi-file and bidirectional transfers never collide
  const receiverStatesRef = useRef(new Map());
  const transferGenerationRef = useRef(0);

  // Serialized outgoing send queue and per-file abort controllers
  const sendQueueRef = useRef([]);
  const activeSendFileIdRef = useRef(null);
  const senderAbortControllersRef = useRef(new Map());

  const flushReceiverBuffer = useCallback((fileId, state) => {
    if (!state || state.buffer.length === 0) return;

    const buffersToSave = state.buffer;
    const batchIndex = state.batchIndex++;
    state.buffer = [];
    state.bytes = 0;

    const combinedBlob = new Blob(buffersToSave);
    const savePromise = storageService.saveChunk(fileId, `batch_${batchIndex}`, combinedBlob);
    state.savePromises.push(savePromise);
  }, []);

  const handleReceivePacket = useCallback((arrayBuffer) => {
    let packet;
    try {
      packet = decodeChunkPacket(arrayBuffer);
    } catch (err) {
      console.error('Failed to decode chunk packet:', err);
      return;
    }

    const { fileId } = packet;
    const state = receiverStatesRef.current.get(fileId);
    if (!state || state.canceled) return;

    if (!state.started) {
      state.started = true;
      dispatch(updateTransferStatus({ fileId, status: 'transferring' }));
    }

    state.buffer.push(packet.data);
    state.bytes += packet.data.byteLength;
    state.chunkCount += 1;

    const fileMeta = store.getState().transfer.files.find((f) => f.id === fileId);
    const totalChunks = fileMeta ? fileMeta.totalChunks : 1;
    const currentChunkCount = state.chunkCount;

    if (currentChunkCount % 100 === 0 || currentChunkCount >= totalChunks) {
      const progress = totalChunks > 0
        ? Math.min(100, Math.round((currentChunkCount / totalChunks) * 100))
        : 100;
      dispatch(updateTransferProgress({
        fileId,
        progress,
        receivedChunks: currentChunkCount,
      }));
    }

    if (state.bytes >= FLUSH_THRESHOLD_BYTES || currentChunkCount >= totalChunks) {
      flushReceiverBuffer(fileId, state);
    }
  }, [dispatch, flushReceiverBuffer]);

  const blastFile = useCallback(async (fileId) => {
    const item = selectedFilesRef.current.find((f) => f.id === fileId);
    if (!item) {
      webrtcService.sendData(JSON.stringify({ type: 'FILE_UNAVAILABLE', fileId }));
      dispatch(updateTransferStatus({ fileId, status: 'canceled' }));
      return;
    }

    const controller = new AbortController();
    senderAbortControllersRef.current.set(fileId, controller);
    const { signal } = controller;

    const file = item.file;
    const totalChunks = Math.ceil(file.size / CHUNK_SIZE);
    let offset = 0;
    let chunkIndex = 0;

    dispatch(resetFileTransfer({ fileId, status: 'transferring' }));
    dispatch(addLog({ message: `Sending ${file.name}...` }));

    let disconnected = false;

    try {
      while (offset < file.size) {
        if (signal.aborted) break;

        const chunkBlob = file.slice(offset, offset + CHUNK_SIZE);
        const arrayBuffer = await chunkBlob.arrayBuffer();

        await webrtcService.waitForBuffer();
        if (signal.aborted) break;

        if (!webrtcService.dataChannel || webrtcService.dataChannel.readyState !== 'open') {
          disconnected = true;
          break;
        }

        const packet = encodeChunkPacket(fileId, chunkIndex, arrayBuffer);
        const sent = webrtcService.sendData(packet);
        if (!sent) {
          disconnected = true;
          break;
        }

        offset += CHUNK_SIZE;
        chunkIndex += 1;

        if (chunkIndex % 100 === 0 || chunkIndex === totalChunks) {
          const progress = totalChunks > 0
            ? Math.min(100, Math.round((chunkIndex / totalChunks) * 100))
            : 100;
          dispatch(updateTransferProgress({
            fileId,
            progress,
            receivedChunks: chunkIndex,
          }));
          await new Promise((resolve) => setTimeout(resolve, 0));
        }
      }
    } catch (error) {
      console.error(`Error sending ${file.name}:`, error);
      disconnected = true;
    } finally {
      senderAbortControllersRef.current.delete(fileId);
    }

    if (signal.aborted) {
      return;
    }

    if (disconnected) {
      dispatch(updateTransferStatus({ fileId, status: 'disconnected' }));
      dispatch(addLog({ message: `Connection lost while sending ${file.name}.`, type: 'error' }));
      return;
    }

    const completeSent = webrtcService.sendData(JSON.stringify({ type: 'TRANSFER_COMPLETE', fileId }));
    if (completeSent) {
      dispatch(updateTransferProgress({
        fileId,
        progress: 100,
        receivedChunks: totalChunks,
      }));
      dispatch(updateTransferStatus({ fileId, status: 'completed' }));
      dispatch(addLog({ message: `Sent ${file.name}!`, type: 'success' }));
    } else {
      dispatch(updateTransferStatus({ fileId, status: 'disconnected' }));
    }
  }, [dispatch]);

  const processSendQueue = useCallback(async () => {
    if (activeSendFileIdRef.current !== null) return;

    try {
      while (sendQueueRef.current.length > 0) {
        if (!webrtcService.dataChannel || webrtcService.dataChannel.readyState !== 'open') {
          while (sendQueueRef.current.length > 0) {
            const pendingId = sendQueueRef.current.shift();
            dispatch(updateTransferStatus({ fileId: pendingId, status: 'disconnected' }));
          }
          break;
        }

        const nextFileId = sendQueueRef.current.shift();
        activeSendFileIdRef.current = nextFileId;
        await blastFile(nextFileId);
        activeSendFileIdRef.current = null;
      }
    } finally {
      activeSendFileIdRef.current = null;
    }
  }, [blastFile, dispatch]);

  const enqueueSendFile = useCallback((fileId) => {
    const item = selectedFilesRef.current.find((f) => f.id === fileId);
    if (!item) {
      webrtcService.sendData(JSON.stringify({ type: 'FILE_UNAVAILABLE', fileId }));
      return;
    }

    if (activeSendFileIdRef.current === fileId || sendQueueRef.current.includes(fileId)) {
      return;
    }

    const isBusy = activeSendFileIdRef.current !== null || sendQueueRef.current.length > 0;
    dispatch(resetFileTransfer({ fileId, status: isBusy ? 'queued' : 'transferring' }));
    sendQueueRef.current.push(fileId);
    processSendQueue();
  }, [dispatch, processSendQueue]);

  useEffect(() => {
    webrtcService.onChannelMessage = async (data) => {
      if (typeof data === 'string') {
        let msg;
        try {
          msg = JSON.parse(data);
        } catch (err) {
          console.error('Invalid control message:', err);
          return;
        }

        if (msg.type === 'FILE_METADATA') {
          const fileId = msg.file.fileId;
          dispatch(addFiles([{ ...msg.file, id: fileId, isMine: false }]));
          if (!receiverStatesRef.current.has(fileId)) {
            dispatch(resetFileTransfer({ fileId, status: 'idle' }));
          }
          dispatch(addLog({ message: `Received metadata for ${msg.file.name}` }));
        } else if (msg.type === 'CHUNK_REQUEST') {
          enqueueSendFile(msg.fileId);
        } else if (msg.type === 'FILE_UNAVAILABLE') {
          const state = receiverStatesRef.current.get(msg.fileId);
          if (state) {
            state.canceled = true;
            receiverStatesRef.current.delete(msg.fileId);
          }
          await storageService.clearFileChunks(msg.fileId);
          dispatch(updateTransferStatus({ fileId: msg.fileId, status: 'canceled' }));
          dispatch(addLog({ message: `File is no longer available from sender.`, type: 'error' }));
        } else if (msg.type === 'TRANSFER_COMPLETE') {
          const fileId = msg.fileId;
          const state = receiverStatesRef.current.get(fileId);
          if (!state || state.canceled) return;

          flushReceiverBuffer(fileId, state);

          const fileMeta = store.getState().transfer.files.find((f) => f.id === fileId);
          const totalChunks = fileMeta ? fileMeta.totalChunks : state.chunkCount;

          dispatch(updateTransferProgress({
            fileId,
            progress: 100,
            receivedChunks: totalChunks,
          }));
          dispatch(updateTransferStatus({ fileId, status: 'finalizing' }));

          try {
            await Promise.all(state.savePromises);
            if (state.canceled) {
              await storageService.clearFileChunks(fileId);
              return;
            }

            if (fileMeta) {
              dispatch(addLog({ message: `Merging ${fileMeta.name}...` }));
              const blob = await mergeChunks(fileId, fileMeta.totalChunks, storageService);
              if (state.canceled) {
                await storageService.clearFileChunks(fileId);
                return;
              }
              downloadBlob(blob, fileMeta.name);
              dispatch(updateTransferStatus({ fileId, status: 'completed' }));
              dispatch(addLog({ message: `Downloaded ${fileMeta.name}!`, type: 'success' }));
            } else {
              dispatch(updateTransferStatus({ fileId, status: 'completed' }));
            }
          } catch (error) {
            dispatch(updateTransferStatus({ fileId, status: 'canceled' }));
            dispatch(addLog({ message: `Error merging file: ${error.message}`, type: 'error' }));
          } finally {
            await storageService.clearFileChunks(fileId);
            const current = receiverStatesRef.current.get(fileId);
            if (current && current.generation === state.generation) {
              receiverStatesRef.current.delete(fileId);
            }
          }
        } else if (msg.type === 'TRANSFER_CANCELED') {
          const fileId = msg.fileId;

          // Cancel outgoing if queued or active
          sendQueueRef.current = sendQueueRef.current.filter((id) => id !== fileId);
          const controller = senderAbortControllersRef.current.get(fileId);
          if (controller) {
            controller.abort();
          }

          // Cancel incoming if active
          const state = receiverStatesRef.current.get(fileId);
          if (state) {
            state.canceled = true;
            await Promise.allSettled(state.savePromises);
            const current = receiverStatesRef.current.get(fileId);
            if (current && current.generation === state.generation) {
              receiverStatesRef.current.delete(fileId);
            }
            await storageService.clearFileChunks(fileId);
          }

          dispatch(updateTransferStatus({ fileId, status: 'canceled' }));
          dispatch(addLog({ message: `Transfer canceled by peer.`, type: 'error' }));
        }
      } else if (data instanceof ArrayBuffer) {
        handleReceivePacket(data);
      } else if (data instanceof Blob) {
        const buffer = await data.arrayBuffer();
        handleReceivePacket(buffer);
      }
    };

    return () => {
      webrtcService.onChannelMessage = null;
    };
  }, [dispatch, enqueueSendFile, flushReceiverBuffer, handleReceivePacket]);

  const appendPreparedEntries = useCallback((entries) => {
    if (!entries || entries.length === 0) return;

    // Wrap File objects with a unique ID so selecting the same file/folder multiple times works cleanly
    const newFilesWithIds = entries.map((entry) => {
      const f = entry.file;
      return {
        id: `${f.name}-${f.size}-${f.lastModified}-${Math.random().toString(36).substring(2, 9)}`.replace(/[^a-zA-Z0-9-]/g, ''),
        file: f,
        isFolder: Boolean(entry.isFolder),
        folderName: entry.folderName || null,
        fileCount: entry.fileCount ?? null,
      };
    });

    const allFiles = [...selectedFilesRef.current, ...newFilesWithIds];
    setSelectedFiles(allFiles);
    selectedFilesRef.current = allFiles;

    const metadataList = newFilesWithIds.map((item) => ({
      id: item.id,
      name: item.file.name,
      size: item.file.size,
      type: item.file.type,
      totalChunks: Math.ceil(item.file.size / CHUNK_SIZE),
      isMine: true,
      isFolder: item.isFolder,
      folderName: item.folderName,
      fileCount: item.fileCount,
    }));

    dispatch(addFiles(metadataList));
  }, [dispatch]);

  const handleFileSelect = useCallback((files) => {
    const fileArray = Array.from(files || []);
    if (fileArray.length === 0) return;
    appendPreparedEntries(fileArray.map((file) => ({ file })));
  }, [appendPreparedEntries]);

  const packAndAddFolders = useCallback(async (folderGroups) => {
    if (!folderGroups || folderGroups.length === 0) return;

    for (const group of folderGroups) {
      try {
        setPreparingFolder({ name: group.name, done: 0, total: group.entries.filter((e) => !e.isDirectory).length });
        const { zipFile, folderName, fileCount } = await createFolderZip(
          group.name,
          group.entries,
          (done, total) => setPreparingFolder({ name: group.name, done, total })
        );
        appendPreparedEntries([{
          file: zipFile,
          isFolder: true,
          folderName,
          fileCount,
        }]);
        dispatch(addLog({ message: `Prepared folder "${folderName}" (${fileCount} files)` }));
      } catch (error) {
        dispatch(addLog({ message: `Could not prepare folder "${group.name}": ${error.message}`, type: 'error' }));
      } finally {
        setPreparingFolder(null);
      }
    }
  }, [appendPreparedEntries, dispatch]);

  const handleFolderSelect = useCallback(async (files) => {
    const folderGroups = groupFolderInputFiles(files);
    if (folderGroups.length === 0) {
      dispatch(addLog({ message: 'Selected folder contains no files. Tip: You can also drag and drop folders.', type: 'error' }));
      return;
    }
    await packAndAddFolders(folderGroups);
  }, [dispatch, packAndAddFolders]);

  const handleDropItems = useCallback(async (dataTransfer) => {
    try {
      const { looseFiles, folders } = await extractDroppedItems(dataTransfer);
      if (looseFiles.length > 0) {
        handleFileSelect(looseFiles);
      }
      if (folders.length > 0) {
        await packAndAddFolders(folders);
      }
    } catch (error) {
      dispatch(addLog({ message: `Error reading dropped items: ${error.message}`, type: 'error' }));
    }
  }, [dispatch, handleFileSelect, packAndAddFolders]);

  const startTransfer = useCallback((specificFileId = null) => {
    if (!webrtcService.dataChannel || webrtcService.dataChannel.readyState !== 'open') {
      dispatch(addLog({ message: 'Peer is not ready yet.', type: 'error' }));
      return;
    }

    const currentTransfers = store.getState().transfer.transfers;
    const filesToAnnounce = specificFileId
      ? selectedFilesRef.current.filter((f) => f.id === specificFileId)
      : selectedFilesRef.current.filter((f) => {
          const status = currentTransfers[f.id]?.status;
          return !status || status === 'idle';
        });

    for (const item of filesToAnnounce) {
      const fileId = item.id;
      const file = item.file;
      const totalChunks = Math.ceil(file.size / CHUNK_SIZE);

      const metadata = {
        type: 'FILE_METADATA',
        file: {
          fileId,
          name: file.name,
          size: file.size,
          fileType: file.type,
          totalChunks,
          isFolder: Boolean(item.isFolder),
          folderName: item.folderName || null,
          fileCount: item.fileCount ?? null,
        },
      };

      const sent = webrtcService.sendData(JSON.stringify(metadata));
      if (sent) {
        dispatch(addLog({ message: `Announcing file ${file.name}` }));
        dispatch(resetFileTransfer({ fileId, status: 'waiting' }));
      } else {
        dispatch(addLog({ message: `Failed to announce ${file.name}`, type: 'error' }));
      }
    }
  }, [dispatch]);

  const requestDownload = useCallback(async (fileId) => {
    if (!webrtcService.dataChannel || webrtcService.dataChannel.readyState !== 'open') {
      dispatch(addLog({ message: 'Connection is not ready yet.', type: 'error' }));
      return;
    }

    if (receiverStatesRef.current.has(fileId)) {
      return;
    }

    const fileMeta = store.getState().transfer.files.find((f) => f.id === fileId);
    if (!fileMeta) return;

    await storageService.clearFileChunks(fileId);

    const generation = ++transferGenerationRef.current;
    receiverStatesRef.current.set(fileId, {
      buffer: [],
      bytes: 0,
      batchIndex: 0,
      chunkCount: 0,
      savePromises: [],
      canceled: false,
      started: false,
      generation,
    });

    dispatch(resetFileTransfer({ fileId, status: 'queued' }));

    const sent = webrtcService.sendData(JSON.stringify({
      type: 'CHUNK_REQUEST',
      fileId,
      chunkIndex: 0,
    }));

    if (!sent) {
      receiverStatesRef.current.delete(fileId);
      dispatch(updateTransferStatus({ fileId, status: 'disconnected' }));
    }
  }, [dispatch]);

  const requestDownloadAll = useCallback(async () => {
    const { files, transfers } = store.getState().transfer;
    const downloadable = files.filter((file) => {
      if (file.isMine) return false;
      const status = transfers[file.id]?.status;
      return !status || ['idle', 'waiting', 'disconnected', 'canceled'].includes(status);
    });

    for (const file of downloadable) {
      await requestDownload(file.id);
    }
  }, [requestDownload]);

  const cancelTransfer = useCallback(async (fileId, notifyPeer = true) => {
    sendQueueRef.current = sendQueueRef.current.filter((id) => id !== fileId);

    const controller = senderAbortControllersRef.current.get(fileId);
    if (controller) {
      controller.abort();
    }

    const state = receiverStatesRef.current.get(fileId);
    if (state) {
      state.canceled = true;
      await Promise.allSettled(state.savePromises);
      const current = receiverStatesRef.current.get(fileId);
      if (current && current.generation === state.generation) {
        receiverStatesRef.current.delete(fileId);
      }
      await storageService.clearFileChunks(fileId);
    }

    if (notifyPeer && webrtcService.dataChannel?.readyState === 'open') {
      webrtcService.sendData(JSON.stringify({ type: 'TRANSFER_CANCELED', fileId }));
    }

    dispatch(updateTransferStatus({ fileId, status: 'canceled' }));
  }, [dispatch]);

  const removeFromQueue = useCallback(async (fileId) => {
    const status = store.getState().transfer.transfers[fileId]?.status;
    const isActive = status === 'transferring' || status === 'queued' || status === 'finalizing';
    await cancelTransfer(fileId, isActive);

    selectedFilesRef.current = selectedFilesRef.current.filter((f) => f.id !== fileId);
    setSelectedFiles(selectedFilesRef.current);
    dispatch(removeFile(fileId));
  }, [cancelTransfer, dispatch]);

  const handlePeerDisconnect = useCallback(async () => {
    sendQueueRef.current = [];
    senderAbortControllersRef.current.forEach((controller) => controller.abort());
    senderAbortControllersRef.current.clear();
    activeSendFileIdRef.current = null;

    const activeReceivers = Array.from(receiverStatesRef.current.entries());
    for (const [fileId, state] of activeReceivers) {
      state.canceled = true;
      await Promise.allSettled(state.savePromises);
      await storageService.clearFileChunks(fileId);
    }
    receiverStatesRef.current.clear();

    const transfers = store.getState().transfer.transfers;
    let hadActive = false;
    Object.entries(transfers).forEach(([fileId, t]) => {
      if (['transferring', 'queued', 'finalizing'].includes(t?.status)) {
        hadActive = true;
        dispatch(updateTransferStatus({ fileId, status: 'disconnected' }));
      }
    });

    if (hadActive) {
      dispatch(addLog({ message: `Peer disconnected. Active transfers stopped.`, type: 'error' }));
    }
  }, [dispatch]);

  const cleanupTransfers = useCallback(() => {
    sendQueueRef.current = [];
    senderAbortControllersRef.current.forEach((controller) => controller.abort());
    senderAbortControllersRef.current.clear();
    activeSendFileIdRef.current = null;

    receiverStatesRef.current.forEach((state) => {
      state.canceled = true;
    });
    receiverStatesRef.current.clear();
    storageService.clearAllData();
  }, []);

  return {
    selectedFiles,
    preparingFolder,
    handleFileSelect,
    handleFolderSelect,
    handleDropItems,
    startTransfer,
    requestDownload,
    requestDownloadAll,
    cancelTransfer,
    removeFromQueue,
    handlePeerDisconnect,
    cleanupTransfers,
  };
};
