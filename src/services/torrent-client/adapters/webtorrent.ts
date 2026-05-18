import WebTorrent from 'webtorrent'
import { promisify } from 'util'
import { mkdir } from 'fs'

import { TorrentAdapter, TorrentAdapterTorrent, TorrentClientError } from '.'

export class WebtorrentAdapter extends TorrentAdapter {
    protected client: WebTorrent.Instance

    constructor(options?: { downloadLimit?: number; uploadLimit?: number }) {
        super(options)
        this.client = new WebTorrent({
            ...({
                downloadLimit: options?.downloadLimit ?? -1,
                uploadLimit: options?.uploadLimit ?? -1,
            } as any),
        })
    }

    async add(magnet: string, path: string): Promise<TorrentAdapterTorrent> {
        await promisify(mkdir)(path, { recursive: true })

        const torrent = this.client.add(magnet, {
            path,
        })

        return new Promise((resolve, reject) => {
            const timeout = setTimeout(() => {
                torrent.destroy(
                    {
                        destroyStore: true,
                    },
                    () => {
                        if (torrent.numPeers === 0) {
                            reject(
                                new TorrentClientError(
                                    'Timeout while loading torrent: no peers found'
                                )
                            )
                        } else {
                            reject(
                                new TorrentClientError(
                                    'Timeout while loading torrent'
                                )
                            )
                        }
                    }
                )
            }, 30 * 1000)

            torrent.on('error', (e) => {
                clearTimeout(timeout)

                if (String(e).includes('duplicate torrent')) {
                    const value = this.client.get(torrent.infoHash)
                    if (value) {
                        resolve(this.createTorrentFromClient(value))
                    } else {
                        reject(e)
                    }
                } else {
                    reject(e)
                }
            })
            torrent.on('metadata', () => {
                torrent.deselect(0, torrent.pieces.length - 1, 0)
                torrent.files.forEach((file) => {
                    file.deselect()
                })
            })

            torrent.on('ready', () => {
                clearTimeout(timeout)

                resolve(this.createTorrentFromClient(torrent))
            })
        })
    }

    async destroy(): Promise<void> {
        return new Promise((resolve, reject) => {
            this.client.destroy((err) => {
                if (err instanceof Error) {
                    reject(err)
                } else {
                    resolve()
                }
            })
        })
    }

    protected createTorrentFromClient(
        torrent: WebTorrent.Torrent
    ): TorrentAdapterTorrent {
        return {
            name: torrent.name,
            files: torrent.files.map((file) => ({
                name: file.name,
                path: file.path,
                length: file.length,
                createReadStream(range) {
                    prioritizeFileRange(torrent, file, range)
                    return file.createReadStream(range)
                },
                select(range) {
                    prioritizeFileRange(torrent, file, range)
                },
                getDownloaded() {
                    return (file as any).downloaded ?? 0
                },
                stop() {
                    file.deselect()
                },
            })),
            async remove() {
                new Promise<void>((resolve, reject) => {
                    torrent.destroy(
                        {
                            destroyStore: true,
                        },
                        (err) => {
                            if (err instanceof Error) {
                                reject(err)
                            } else {
                                resolve()
                            }
                        }
                    )
                })
            },
            getDownloadSpeed() {
                return torrent.downloadSpeed ?? 0
            },
            getDownloaded() {
                return torrent.downloaded ?? 0
            },
            getProgress() {
                return torrent.progress ?? 0
            },
            getNumPeers() {
                return torrent.numPeers ?? 0
            },
            getPeers() {
                return ((torrent as any).wires || []).map((wire: any) => ({
                    address: wire.remoteAddress || wire.peerAddress || wire.addr || 'unknown',
                    port: wire.remotePort,
                    type: wire.type,
                    downloadSpeed:
                        typeof wire.downloadSpeed === 'function'
                            ? wire.downloadSpeed()
                            : 0,
                    uploadSpeed:
                        typeof wire.uploadSpeed === 'function'
                            ? wire.uploadSpeed()
                            : 0,
                    downloaded: wire.downloaded || 0,
                    uploaded: wire.uploaded || 0,
                    amChoking: wire.amChoking,
                    peerChoking: wire.peerChoking,
                    requests: Array.isArray(wire.requests)
                        ? wire.requests.length
                        : undefined,
                }))
            },
            getUploadSpeed() {
                return torrent.uploadSpeed ?? 0
            },
            getUploaded() {
                return torrent.uploaded ?? 0
            },
        }
    }
}

function prioritizeFileRange(
    torrent: WebTorrent.Torrent,
    file: WebTorrent.TorrentFile,
    range?: { start?: number; end?: number }
): void {
    file.select()

    const pieceLength = (torrent as any).pieceLength
    const startPiece = (file as any)._startPiece
    const endPiece = (file as any)._endPiece

    if (
        typeof pieceLength !== 'number' ||
        typeof startPiece !== 'number' ||
        typeof endPiece !== 'number'
    ) {
        return
    }

    const rangeStart = Math.max(range?.start ?? 0, 0)
    const rangeEnd = Math.min(
        range?.end ?? rangeStart + pieceLength * 32,
        file.length - 1
    )
    const criticalStartPiece = startPiece + Math.floor(rangeStart / pieceLength)
    const criticalEndPiece = Math.min(
        startPiece + Math.floor(rangeEnd / pieceLength),
        endPiece
    )

    if (criticalEndPiece >= criticalStartPiece) {
        ;(torrent as any).critical?.(criticalStartPiece, criticalEndPiece)
    }
}
