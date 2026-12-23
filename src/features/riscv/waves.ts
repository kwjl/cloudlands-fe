// dv.cpp emits one pre-edge sample per active cycle, including stalls and the stop fault.
const sampleLine =
  /^([1-9]\d{0,3}) ([\da-f]{16}) ([\da-f]{8}) ([0-9]|[12]\d|3[01]) ([\da-f]{16}) ([01]) ([01])$/i;
const maxSamples = 4096;

interface Sample {
  pc: string;
  insn: string;
  rd: number;
  data: string;
  retire: number;
  fault: number;
  issueValid?: number;
  issuePc?: string;
  issueBypass?: number;
}

export function parseWaves(text: string, vcd?: string): Sample[] | null {
  if (!text) return [];
  // Bound the allocation before splitting (54 columns plus LF at most).
  if (text.length > 55 * maxSamples) return null;
  const lines = (text.endsWith('\n') ? text.slice(0, -1) : text).split('\n', maxSamples + 1);
  if (lines.length > maxSamples) return null;
  const samples: Sample[] = [];
  for (const line of lines) {
    const match = sampleLine.exec(line);
    // Never drop a bad row. That would move the mismatch to a different instruction.
    if (!match || Number(match[1]) !== samples.length + 1) return null;
    const [, , pc, insn, rd, data, retire, fault] = match;
    samples.push({
      pc: pc.toLowerCase(),
      insn: insn.toLowerCase(),
      rd: Number(rd),
      data: data.toLowerCase(),
      retire: Number(retire),
      fault: Number(fault),
    });
  }
  if (vcd !== undefined && !attachIssue(samples, vcd)) return null;
  return samples;
}

// The two pipeline variants expose their issue decision in the Verilator VCD.
// Sample just before each positive edge and cross-check the retirement port
// values before showing internal signals next to an architectural event.
function attachIssue(rows: Sample[], vcd: string) {
  if (vcd.length > 2 * 1024 * 1024) return false;
  const pins = new Map<string, string>();
  const values = new Map<string, bigint>();
  const names = new Set(['clock', ...signals, ...issueSignals]);
  let time = 1;
  for (const line of vcd.split('\n')) {
    if (time === 1 && line.includes('$var ')) {
      const [, , , id, name] = line.trim().split(/\s+/);
      // Verilator declares the top ports first. Ignore nested ALU ports of the same name.
      if (names.delete(name)) pins.set(id, name);
    } else if (line.startsWith('#')) {
      if (Number(line.slice(1)) !== time + 1) return false;
      if (time % 2 === 0) {
        const row = rows[time / 2 - 1];
        if (!row || values.get('clock') !== 0n) return false;
        for (const key of signals) {
          const value = row[key];
          if (values.get(key) !== BigInt(typeof value === 'string' ? '0x' + value : value))
            return false;
        }
        const pc = values.get('issuePc');
        if (pc === undefined || !values.has('issueValid') || !values.has('issueBypass'))
          return false;
        row.issuePc = pc.toString(16).padStart(16, '0');
        row.issueValid = Number(values.get('issueValid'));
        row.issueBypass = Number(values.get('issueBypass'));
        if (row.issueBypass > row.issueValid || row.issueValid > 1) return false;
      }
      time++;
    } else if (time > 1 && line) {
      const split = line.startsWith('b') ? line.indexOf(' ') : 0;
      const key = pins.get(line.slice(split + 1));
      if (!key) continue;
      const bits = split ? line.slice(1, split) : line[0];
      if (!/^[01]{1,64}$/.test(bits)) return false;
      values.set(key, BigInt('0b' + bits));
    }
  }
  return time === 2 * rows.length + 1 && values.get('clock') === 1n;
}

// Only the 16 encodings supported by TinyChip's IntegerUnit. Decode the destination
// from the word independently of the observed rd port.
const op = ['ADD', 'SLL', 'SLT', 'SLTU', 'XOR', 'SRL', 'OR', 'AND'];
const opImm = ['ADDI', '', 'SLTI', 'SLTIU', 'XORI', '', 'ORI', 'ANDI'];

export function decodeInstruction(insn: string): string | undefined {
  const word = Number.parseInt(insn, 16);
  const opcode = word & 127;
  const funct3 = (word >>> 12) & 7;
  const funct7 = word >>> 25;
  const operands = `x${(word >>> 7) & 31}, x${(word >>> 15) & 31}`;
  if (opcode === 0x13 && opImm[funct3]) {
    return `${opImm[funct3]} ${operands}, ${word >> 20}`;
  }
  if (opcode !== 0x33) return;
  let name = op[funct3];
  if (funct7 === 32 && funct3 === 0) name = 'SUB';
  else if (funct7 === 32 && funct3 === 5) name = 'SRA';
  else if (funct7 !== 0) return;
  return `${name} ${operands}, x${(word >>> 20) & 31}`;
}

export function stepEvent(samples: Sample[], cycle: number, direction: -1 | 1) {
  for (let i = cycle - 1 + direction; samples[i]; i += direction) {
    if (samples[i].retire || samples[i].fault) return i + 1;
  }
  return cycle;
}

// All public coordinates are one-based cycles. Keep the plot still while scrubbing.
export function waveView(total: number, cycle: number, span = 16, first?: number) {
  const count = Math.min(span, total);
  if (first === undefined || cycle < first || cycle >= first + count) {
    first = Math.max(1, Math.min(cycle - Math.floor(count / 2), total - count + 1));
  }
  return { cycle, first, count };
}

export function cycleAt(first: number, count: number, fraction: number) {
  return first + Math.max(0, Math.min(count - 1, Math.floor(fraction * count)));
}

export const signals = ['retire', 'fault', 'pc', 'insn', 'rd', 'data'] as const;
export const issueSignals = ['issueValid', 'issuePc', 'issueBypass'] as const;

// One path per signal, even for a full capture. Draw a bus crossing only when
// the value changes, and label a held value once if the entire label fits.
export function waveLane(samples: Sample[], signal: keyof Sample, width: number) {
  const labels: { x: number; text: string }[] = [];
  const bit =
    signal === 'retire' ||
    signal === 'fault' ||
    signal === 'issueValid' ||
    signal === 'issueBypass';
  const pitch = width / samples.length;
  const bevel = Math.min(4, pitch / 3);
  let path = '';
  for (let i = 0; i < samples.length;) {
    const value = samples[i][signal];
    let end = i + 1;
    while (end < samples.length && samples[end][signal] === value) end++;
    const left = i * pitch;
    const right = end * pitch;
    if (bit) {
      path += `${i ? 'V' : 'M0 '}${value ? -8 : 8}H${right}`;
    } else {
      const a = i ? left + bevel : left;
      const b = end < samples.length ? right - bevel : right;
      path += `M${left} 0L${a} -8H${b}L${right} 0L${b} 8H${a}Z`;
      const text = signal === 'rd' ? `x${value}` : '0x' + String(value).replace(/^0+(?=.)/, '');
      if (right - left >= text.length * 7 + 14) labels.push({ x: (left + right) / 2, text });
    }
    i = end;
  }
  return { signal, bit, path, labels };
}
