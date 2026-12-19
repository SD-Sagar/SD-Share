// Safe chunk size for WebRTC Data Channels is 64KB
export const CHUNK_SIZE = 64 * 1024;

export const generateFileId = (file) => {
  return `${file.name}-${file.size}-${file.lastModified}`.replace(/[^a-zA-Z0-9-]/g, '');
};

export const sliceFile = (file, chunkSize = CHUNK_SIZE) => {
  const chunks = [];
  let offset = 0;
  
  while (offset < file.size) {
    chunks.push(file.slice(offset, offset + chunkSize));
    offset += chunkSize;
  }
  
  return chunks;
};

// Generate SHA-256 hash for a ArrayBuffer chunk
export const hashChunk = async (arrayBuffer) => {
  const hashBuffer = await crypto.subtle.digest('SHA-256', arrayBuffer);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
};

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

/**
 * Frames a binary chunk with a compact JSON header containing fileId and chunkIndex
 * so multi-file and bidirectional transfers never collide on the shared DataChannel.
 */
export const encodeChunkPacket = (fileId, chunkIndex, arrayBuffer) => {
  const headerBytes = textEncoder.encode(JSON.stringify({ f: fileId, i: chunkIndex }));
  const packet = new Uint8Array(4 + headerBytes.byteLength + arrayBuffer.byteLength);
  const view = new DataView(packet.buffer);
  view.setUint32(0, headerBytes.byteLength, false);
  packet.set(headerBytes, 4);
  packet.set(new Uint8Array(arrayBuffer), 4 + headerBytes.byteLength);
  return packet.buffer;
};

/**
 * Decodes a framed binary chunk packet into { fileId, chunkIndex, data }.
 */
export const decodeChunkPacket = (arrayBuffer) => {
  if (arrayBuffer.byteLength < 4) {
    throw new Error('Invalid chunk packet');
  }
  const view = new DataView(arrayBuffer);
  const headerLength = view.getUint32(0, false);
  if (headerLength === 0 || 4 + headerLength > arrayBuffer.byteLength) {
    throw new Error('Corrupted chunk packet header');
  }
  const headerBytes = new Uint8Array(arrayBuffer, 4, headerLength);
  const header = JSON.parse(textDecoder.decode(headerBytes));
  const data = arrayBuffer.slice(4 + headerLength);
  return {
    fileId: header.f,
    chunkIndex: header.i,
    data,
  };
};

export const mergeChunks = async (fileId, totalChunks, storageService) => {
  if (totalChunks === 0) {
    return new Blob([]);
  }
  const chunks = [];
  let batchIndex = 0;
  while (true) {
    const chunkData = await storageService.getChunk(fileId, `batch_${batchIndex}`);
    if (!chunkData) {
      if (batchIndex === 0) throw new Error(`No data found for file ${fileId}`);
      break;
    }
    chunks.push(chunkData);
    batchIndex++;
  }
  return new Blob(chunks);
};

export const downloadBlob = (blob, filename) => {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  // Delay revocation slightly so browsers do not abort large blob downloads
  setTimeout(() => URL.revokeObjectURL(url), 10000);
};
