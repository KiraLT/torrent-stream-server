export interface TorrentAdapterTorrent {
    name: string
    files: TorrentAdapterFile[]
    remove(): Promise<void>
    getDownloadSpeed(): number
    getDownloaded(): number
    getProgress(): number
    getNumPeers(): number
    getPeers?(): TorrentAdapterPeer[]
    getUploadSpeed(): number
    getUploaded(): number
}

export interface TorrentAdapterPeer {
    address: string
    port?: number
    type?: string
    downloadSpeed: number
    uploadSpeed: number
    downloaded: number
    uploaded: number
    amChoking?: boolean
    peerChoking?: boolean
    requests?: number
}

export interface TorrentAdapterFile {
    name: string
    path: string
    length: number
    createReadStream(opts?: {
        start: number
        end: number
    }): NodeJS.ReadableStream
    select?(range?: { start?: number; end?: number }): void
    getDownloaded?(): number
    stop(): void
}

export abstract class TorrentAdapter {
    constructor(_options?: { downloadLimit?: number; uploadLimit?: number }) {}

    public abstract add(
        magnet: string,
        path: string
    ): Promise<TorrentAdapterTorrent>
    public abstract destroy(): Promise<void>
}

export class TorrentClientError extends Error {}
