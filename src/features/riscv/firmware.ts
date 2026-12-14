import { address, type Variant } from './run';

// Read a bounded, little-endian RISC-V executable without loading or executing it.
export async function inspectElf(buffer: ArrayBuffer, f: Variant['firmware']) {
  const view = new DataView(buffer);
  if (
    buffer.byteLength < 52 ||
    view.getUint32(0) !== 0x7f454c46 ||
    view.getUint8(5) !== 1 ||
    view.getUint8(6) !== 1 ||
    view.getUint16(16, true) !== 2 ||
    view.getUint16(18, true) !== 243
  )
    return;
  const bits = ({ 1: 32, 2: 64 } as Record<number, number>)[view.getUint8(4)];
  if (!bits || buffer.byteLength < (bits === 64 ? 64 : 52)) return;
  const entry = address(
    bits === 64 ? view.getBigUint64(24, true) : BigInt(view.getUint32(24, true)),
  );
  const bytes = await crypto.subtle.digest('SHA-256', buffer);
  const sha = Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('');
  const matches = sha === f.elf && entry === f.entry && f.isa.toLowerCase().startsWith('rv' + bits);
  return { bits, entry, sha, matches };
}
