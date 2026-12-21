// The Techalogic DC-1 helmet camera over its Wi-Fi (Novatek dashcam protocol, see docs/dc1-protocol.md).
// The protocol lives here; getting packets onto the camera's network is the transport's job
// (the native Dc1Camera plugin in the Android app).

export interface Dc1Transport {
  // Text of an HTTP GET on the camera, path starting with '/'.
  get(path: string): Promise<string>
  // Bytes of an HTTP GET on the camera.
  download(path: string): Promise<Blob>
}

export interface Dc1Reply {
  cmd: number
  status: number
  value?: string
  string?: string
}

export interface Dc1File {
  name: string // 20261219110552_005617A.JPG
  path: string // /MotorDV/Photo/20261219110552_005617A.JPG
  folder: string // Photo, Movie or RO
  size: number
  time: string // as the camera wrote it: 2026/12/19 11:05:52
  lens?: 'A' | 'B'
}

const tag = (xml: string, name: string) => xml.match(new RegExp(`<${name}>([^<]*)</${name}>`))?.[1]

export function parseReply(xml: string): Dc1Reply {
  const cmd = tag(xml, 'Cmd')
  const status = tag(xml, 'Status')
  if (cmd === undefined || status === undefined) throw new Error('The camera sent an unexpected reply.')
  return { cmd: +cmd, status: +status, value: tag(xml, 'Value'), string: tag(xml, 'String') }
}

export function parseFileList(xml: string): Dc1File[] {
  const files: Dc1File[] = []
  for (const [entry] of xml.matchAll(/<File>[\s\S]*?<\/File>/g)) {
    const name = tag(entry, 'NAME')
    const fpath = tag(entry, 'FPATH')
    if (!name || !fpath) continue
    // A:\MotorDV\Photo\x.JPG -> /MotorDV/Photo/x.JPG
    const path = fpath.replace(/^[A-Z]:/, '').replace(/\\/g, '/')
    const folder = path.split('/').slice(-2, -1)[0] ?? ''
    const lens = name.match(/([AB])\.[^.]+$/)?.[1] as 'A' | 'B' | undefined
    files.push({ name, path, folder, size: +(tag(entry, 'SIZE') ?? 0), time: tag(entry, 'TIME') ?? '', lens })
  }
  return files
}

const pad = (n: number) => String(n).padStart(2, '0')

export class Dc1 {
  constructor(private transport: Dc1Transport) {}

  async command(cmd: number, args: { par?: number; str?: string } = {}): Promise<Dc1Reply> {
    let q = `/?custom=1&cmd=${cmd}`
    if (args.par !== undefined) q += `&par=${args.par}`
    if (args.str !== undefined) q += `&str=${encodeURIComponent(args.str)}`
    const reply = parseReply(await this.transport.get(q))
    if (reply.status < 0) throw new Error(`The camera refused command ${cmd} (status ${reply.status}).`)
    return reply
  }

  heartbeat = () => this.command(3016)
  firmware = async () => (await this.command(3012)).string ?? ''
  mac = async () => (await this.command(9091)).string ?? ''

  // The camera has no clock source of its own: set it from the phone, as Viidure does on connect.
  async setClock(now = new Date()) {
    await this.command(3005, { str: `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}` })
    await this.command(3006, { str: `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}` })
  }

  async files(): Promise<Dc1File[]> {
    return parseFileList(await this.transport.get('/?custom=1&cmd=3015'))
  }

  // The photos of one lens, or of both (each photo is a pair: …A front, …B rear).
  async photos(lens: 'A' | 'B' | 'both' = 'A'): Promise<Dc1File[]> {
    return (await this.files())
      .filter((f) => f.folder === 'Photo' && (lens === 'both' || f.lens === lens))
      .sort((a, b) => a.name.localeCompare(b.name))
  }

  download = (file: Dc1File) => this.transport.download(file.path)

  // Takes a photo (the camera keeps recording) and returns it once it appears in the file list.
  async takePhoto(lens: 'A' | 'B' = 'A', wait = 8000): Promise<{ file: Dc1File; photo: Blob }> {
    const before = new Set((await this.photos(lens)).map((f) => f.name))
    await this.command(2017)
    const until = Date.now() + wait
    while (Date.now() < until) {
      const fresh = (await this.photos(lens)).filter((f) => !before.has(f.name))
      if (fresh.length) {
        const file = fresh[fresh.length - 1]
        return { file, photo: await this.download(file) }
      }
      await new Promise((r) => setTimeout(r, 400))
    }
    throw new Error('The camera took no photo.')
  }
}
