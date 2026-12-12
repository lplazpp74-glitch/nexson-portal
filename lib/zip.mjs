import crypto from "node:crypto";

/**
 * Pure-JS ZIP Central Directory parser (no native/npm dependencies).
 * Extracts file list (path, size, crc32) and detects forbidden -sources.jar files.
 */
export function inspectZipBuffer(buf) {
  const sha256 = crypto.createHash("sha256").update(buf).digest("hex");
  const files = [];
  let hasSourcesJar = false;

  if (!Buffer.isBuffer(buf) || buf.length < 22) {
    return { sha256, size: buf ? buf.length : 0, files, hasSourcesJar, validZip: false };
  }

  // Locate End of Central Directory (EOCD) signature 0x06054b50 from the end
  const minEocd = Math.max(0, buf.length - 65557);
  let eocdOffset = -1;
  for (let i = buf.length - 22; i >= minEocd; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }

  if (eocdOffset === -1) {
    return { sha256, size: buf.length, files, hasSourcesJar, validZip: false };
  }

  const totalEntries = buf.readUInt16LE(eocdOffset + 10);
  const cdSize = buf.readUInt32LE(eocdOffset + 12);
  const cdOffset = buf.readUInt32LE(eocdOffset + 16);

  if (cdOffset + cdSize > buf.length) {
    return { sha256, size: buf.length, files, hasSourcesJar, validZip: false };
  }

  let cursor = cdOffset;
  for (let idx = 0; idx < totalEntries && cursor + 46 <= buf.length; idx++) {
    if (buf.readUInt32LE(cursor) !== 0x02014b50) break;
    const crc32 = buf.readUInt32LE(cursor + 16);
    const uncompressedSize = buf.readUInt32LE(cursor + 24);
    const nameLen = buf.readUInt16LE(cursor + 28);
    const extraLen = buf.readUInt16LE(cursor + 30);
    const commentLen = buf.readUInt16LE(cursor + 32);

    const nameStart = cursor + 46;
    const nameEnd = nameStart + nameLen;
    if (nameEnd > buf.length) break;

    const entryPath = buf.subarray(nameStart, nameEnd).toString("utf8");
    cursor = nameEnd + extraLen + commentLen;

    if (!entryPath.endsWith("/")) {
      const lower = entryPath.toLowerCase();
      if (lower.endsWith("-sources.jar") || lower.includes("/src/main/")) {
        hasSourcesJar = true;
      }
      files.push({
        path: entryPath,
        size: uncompressedSize,
        crc32: crc32.toString(16).padStart(8, "0"),
      });
    }
  }

  return { sha256, size: buf.length, files, hasSourcesJar, validZip: true };
}
