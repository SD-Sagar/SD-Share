const textEncoder = new TextEncoder();
const CRC_CHUNK_SIZE = 1024 * 1024; // 1MB slice for non-blocking CRC-32 calculation
const MAX_ZIP_SIZE = 0xffffffff; // 4GB - 1 standard 32-bit ZIP limit

// Precompute IEEE 802.3 CRC-32 lookup table
const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  }
  CRC_TABLE[i] = c >>> 0;
}

const computeBlobCrc32 = async (blob) => {
  let crc = 0xffffffff;
  let offset = 0;

  while (offset < blob.size) {
    const slice = blob.slice(offset, offset + CRC_CHUNK_SIZE);
    const buffer = await slice.arrayBuffer();
    const bytes = new Uint8Array(buffer);

    for (let i = 0; i < bytes.length; i++) {
      crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
    }

    offset += CRC_CHUNK_SIZE;
    if (offset < blob.size) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  }

  return (crc ^ 0xffffffff) >>> 0;
};

const toDosTimeDate = (timestamp) => {
  const date = new Date(timestamp || Date.now());
  const year = Math.min(2107, Math.max(1980, date.getFullYear()));
  const month = date.getMonth() + 1;
  const day = date.getDate();
  const hours = date.getHours();
  const minutes = date.getMinutes();
  const seconds = Math.floor(date.getSeconds() / 2);

  const dosTime = (hours << 11) | (minutes << 5) | seconds;
  const dosDate = ((year - 1980) << 9) | (month << 5) | day;
  return { dosTime, dosDate };
};

const normalizeZipPath = (rawPath, isDirectory = false) => {
  const cleaned = String(rawPath || '')
    .replace(/\\/g, '/')
    .split('/')
    .filter((seg) => seg && seg !== '.' && seg !== '..')
    .join('/');

  if (!cleaned) return '';
  return isDirectory && !cleaned.endsWith('/') ? `${cleaned}/` : cleaned;
};

/**
 * Builds a standard uncompressed (Store method 0) ZIP File from Blob/File entries
 * without loading entire file contents into RAM.
 */
export const createFolderZip = async (folderName, entries, onProgress = null) => {
  const safeFolderName = normalizeZipPath(folderName, false) || 'shared-folder';

  if (entries.length > 0xffff) {
    throw new Error('Folder contains too many items for a single archive (max 65,535).');
  }

  const parts = [];
  const centralRecords = [];
  let offset = 0;
  let fileCount = 0;

  const totalFiles = entries.filter((e) => !e.isDirectory).length;
  let processedFiles = 0;

  for (const entry of entries) {
    const isDir = Boolean(entry.isDirectory);
    const entryPath = normalizeZipPath(entry.path, isDir);
    if (!entryPath) continue;

    const nameBytes = textEncoder.encode(entryPath);
    const fileSize = isDir ? 0 : (entry.file?.size || 0);
    const crc = isDir || fileSize === 0 ? 0 : await computeBlobCrc32(entry.file);
    const { dosTime, dosDate } = toDosTimeDate(entry.lastModified ?? entry.file?.lastModified);

    if (offset + 30 + nameBytes.length + fileSize > MAX_ZIP_SIZE) {
      throw new Error('Folder exceeds the 4GB single-archive browser limit.');
    }

    // Local File Header (30 bytes + filename)
    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true); // Local file header signature
    lv.setUint16(4, 20, true);         // Version needed (2.0)
    lv.setUint16(6, 0x0800, true);     // UTF-8 filename flag
    lv.setUint16(8, 0, true);          // Compression method: 0 (Store)
    lv.setUint16(10, dosTime, true);
    lv.setUint16(12, dosDate, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, fileSize, true);
    lv.setUint32(22, fileSize, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);         // Extra field length
    localHeader.set(nameBytes, 30);

    parts.push(localHeader);
    if (!isDir && fileSize > 0 && entry.file) {
      parts.push(entry.file);
    }

    centralRecords.push({
      nameBytes,
      crc,
      fileSize,
      dosTime,
      dosDate,
      localHeaderOffset: offset,
      isDir,
    });

    offset += localHeader.byteLength + fileSize;

    if (!isDir) {
      fileCount += 1;
      processedFiles += 1;
      if (onProgress) {
        onProgress(processedFiles, totalFiles);
      }
    }
  }

  const centralDirOffset = offset;
  let centralDirSize = 0;

  for (const rec of centralRecords) {
    const centralHeader = new Uint8Array(46 + rec.nameBytes.length);
    const cv = new DataView(centralHeader.buffer);
    cv.setUint32(0, 0x02014b50, true); // Central file header signature
    cv.setUint16(4, 0x0314, true);     // Version made by (Unix / 2.0)
    cv.setUint16(6, 20, true);         // Version needed (2.0)
    cv.setUint16(8, 0x0800, true);     // UTF-8 filename flag
    cv.setUint16(10, 0, true);         // Compression method: 0 (Store)
    cv.setUint16(12, rec.dosTime, true);
    cv.setUint16(14, rec.dosDate, true);
    cv.setUint32(16, rec.crc, true);
    cv.setUint32(20, rec.fileSize, true);
    cv.setUint32(24, rec.fileSize, true);
    cv.setUint16(28, rec.nameBytes.length, true);
    cv.setUint16(30, 0, true);         // Extra field length
    cv.setUint16(32, 0, true);         // File comment length
    cv.setUint16(34, 0, true);         // Disk number start
    cv.setUint16(36, 0, true);         // Internal file attributes
    cv.setUint32(38, rec.isDir ? 0x41ed0010 : 0x81a40000, true); // External attributes
    cv.setUint32(42, rec.localHeaderOffset, true);
    centralHeader.set(rec.nameBytes, 46);

    parts.push(centralHeader);
    centralDirSize += centralHeader.byteLength;
  }

  if (centralDirOffset + centralDirSize + 22 > MAX_ZIP_SIZE) {
    throw new Error('Folder exceeds the 4GB single-archive browser limit.');
  }

  // End of Central Directory Record (22 bytes)
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, centralRecords.length, true);
  ev.setUint16(10, centralRecords.length, true);
  ev.setUint32(12, centralDirSize, true);
  ev.setUint32(16, centralDirOffset, true);
  ev.setUint16(20, 0, true);

  parts.push(eocd);

  const zipBlob = new Blob(parts, { type: 'application/zip' });
  const zipFile = new File([zipBlob], `${safeFolderName}.zip`, {
    type: 'application/zip',
    lastModified: Date.now(),
  });

  return {
    zipFile,
    folderName: safeFolderName,
    fileCount,
  };
};

const readAllDirectoryEntries = (directoryReader) => {
  return new Promise((resolve, reject) => {
    const allEntries = [];
    const readBatch = () => {
      directoryReader.readEntries(
        (batch) => {
          if (batch.length === 0) {
            resolve(allEntries);
          } else {
            allEntries.push(...batch);
            readBatch();
          }
        },
        (err) => reject(err)
      );
    };
    readBatch();
  });
};

const getEntryFile = (fileEntry) => {
  return new Promise((resolve, reject) => {
    fileEntry.file(resolve, reject);
  });
};

const collectDirectoryContents = async (dirEntry, currentPath, outEntries) => {
  const reader = dirEntry.createReader();
  const children = await readAllDirectoryEntries(reader);

  if (children.length === 0) {
    outEntries.push({
      path: `${currentPath}/`,
      isDirectory: true,
      lastModified: Date.now(),
    });
    return;
  }

  for (const child of children) {
    const childPath = `${currentPath}/${child.name}`;
    if (child.isFile) {
      const file = await getEntryFile(child);
      outEntries.push({
        path: childPath,
        file,
        isDirectory: false,
        lastModified: file.lastModified,
      });
    } else if (child.isDirectory) {
      await collectDirectoryContents(child, childPath, outEntries);
    }
  }
};

/**
 * Extracts loose files and recursively traversed folders from a drop event's DataTransfer.
 */
export const extractDroppedItems = async (dataTransfer) => {
  const looseFiles = [];
  const folders = [];

  const items = Array.from(dataTransfer?.items || []);
  // Must call webkitGetAsEntry synchronously before any await
  const entries = items
    .map((item) => (typeof item.webkitGetAsEntry === 'function' ? item.webkitGetAsEntry() : null))
    .filter(Boolean);

  if (entries.length === 0) {
    const fallbackFiles = Array.from(dataTransfer?.files || []);
    return { looseFiles: fallbackFiles, folders };
  }

  for (const entry of entries) {
    if (entry.isFile) {
      const file = await getEntryFile(entry);
      looseFiles.push(file);
    } else if (entry.isDirectory) {
      const folderEntries = [];
      await collectDirectoryContents(entry, entry.name, folderEntries);
      folders.push({
        name: entry.name,
        entries: folderEntries,
      });
    }
  }

  return { looseFiles, folders };
};

/**
 * Groups files selected via <input webkitdirectory> by their root folder name.
 */
export const groupFolderInputFiles = (fileList) => {
  const files = Array.from(fileList || []);
  if (files.length === 0) return [];

  const grouped = new Map();

  for (const file of files) {
    const relPath = file.webkitRelativePath || file.name;
    const rootName = relPath.split('/')[0] || 'shared-folder';

    if (!grouped.has(rootName)) {
      grouped.set(rootName, []);
    }

    grouped.get(rootName).push({
      path: relPath,
      file,
      isDirectory: false,
      lastModified: file.lastModified,
    });
  }

  return Array.from(grouped.entries()).map(([name, entries]) => ({
    name,
    entries,
  }));
};
