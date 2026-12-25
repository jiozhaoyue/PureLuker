export const EOL = '\n';
export function platform(): string { return 'linux'; }
export function arch(): string { return 'x64'; }
export function type(): string { return 'Linux'; }
export function release(): string { return '6.0.0-browser'; }
export function hostname(): string { return 'pureluker-browser'; }
export function homedir(): string { return '/app'; }
export function tmpdir(): string { return '/tmp'; }
export function endianness(): string { return 'LE'; }
export function cpus(): Array<{ model: string; speed: number; times: Record<string, number> }> {
  const count = typeof navigator !== 'undefined' && navigator.hardwareConcurrency ? navigator.hardwareConcurrency : 4;
  return Array.from({ length: count }, () => ({ model: 'Browser CPU', speed: 2400, times: { user: 0, nice: 0, sys: 0, idle: 0, irq: 0 } }));
}
export function totalmem(): number { return 4 * 1024 * 1024 * 1024; }
export function freemem(): number { return 2 * 1024 * 1024 * 1024; }
export function networkInterfaces(): Record<string, unknown[]> {
  return { lo: [{ address: '127.0.0.1', netmask: '255.0.0.0', family: 'IPv4', mac: '00:00:00:00:00:00', internal: true, cidr: '127.0.0.1/8' }] };
}
export function userInfo() { return { username: 'pureluker', homedir: '/app', shell: '/bin/sh', uid: 1000, gid: 1000 }; }
export const constants = { signals: {}, errno: {} };
export default { EOL, platform, arch, type, release, hostname, homedir, tmpdir, endianness, cpus, totalmem, freemem, networkInterfaces, userInfo, constants };
