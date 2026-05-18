import pump from 'pump'
import rangeParser from 'range-parser'
import { HttpError, HttpStatusCodes } from 'common-stuff'
import archiver from 'archiver'
import { Readable } from 'stream'

import { filterFiles } from '../services/torrent-client'
import { Globals } from '../config'
import { verifyJwtToken, getSteamUrl } from '../helpers'
import { createRoute, Route, getRouteUrl } from '../services/openapi'

const STREAM_SOCKET_TIMEOUT_MS = 2 * 60 * 60 * 1000
const STREAM_PREFETCH_BYTES = 64 * 1024 * 1024

export function getStreamRouter(
    { config, client }: Globals,
): Route[] {
    const encodeToken = config.security.streamApi.key || config.security.apiKey

    type Params = {
        torrent: string
        file?: string
        fileType?: string
        fileIndex?: number
        output?: string
    }
    const parseParams = (params: Params): Params => {
        if (encodeToken) {
            if (
                params.file ||
                params.fileIndex ||
                params.fileType ||
                params.output
            ) {
                throw new HttpError(
                    HttpStatusCodes.BAD_REQUEST,
                    `All parameters should be encoded with JWT`
                )
            }

            const data = verifyJwtToken<Params>(
                params.torrent,
                encodeToken,
                config.security.streamApi.maxAge
            )

            if (!data) {
                throw new HttpError(
                    HttpStatusCodes.FORBIDDEN,
                    'Incorrect JWT encofding'
                )
            }

            return data
        }

        return params
    }

    return [
        createRoute('getStream', async (req, res) => {
            const {
                torrent: link,
                output,
                ...params
            } = parseParams({
                torrent: req.params.torrent,
                ...req.query,
            })

            if (typeof req.socket.setTimeout === 'function') {
                req.socket.setTimeout(STREAM_SOCKET_TIMEOUT_MS)
            }
            if (typeof req.socket.setNoDelay === 'function') {
                req.socket.setNoDelay(true)
            }
            if (typeof req.socket.setKeepAlive === 'function') {
                req.socket.setKeepAlive(true)
            }

            const torrent = await client.addTorrent(link)
            const files = filterFiles(torrent.files, params)
            const file = files[0]
            const fileName =
                file && files.length === 1 ? file.name : torrent.name

            if (output === 'zip') {
                res.attachment(`${fileName}.zip`)

                const archive = archiver('zip')

                files.forEach((file) => {
                    archive.append(file.createReadStream() as Readable, {
                        name: file.path,
                    })
                })

                archive.finalize()

                return pump(archive, res, () => {
                    files.forEach((file) => {
                        file.stop()
                    })
                })
            }

            if (!file) {
                throw new HttpError(HttpStatusCodes.NOT_FOUND)
            }

            res.type(file.type || 'application/octet-stream')
            res.setHeader('Content-Disposition', getInlineDisposition(fileName))
            res.setHeader('Accept-Ranges', 'bytes')
            res.setHeader('Cache-Control', 'public, max-age=0, no-transform')
            res.setHeader('X-Accel-Buffering', 'no')

            const parsedRange = req.headers.range
                ? rangeParser(file.length, req.headers.range)
                : undefined

            if (parsedRange === -1) {
                res.statusCode = HttpStatusCodes.REQUESTED_RANGE_NOT_SATISFIABLE
                res.setHeader('Content-Range', `bytes */${file.length}`)
                return res.end()
            }

            if (parsedRange === -2) {
                throw new HttpError(
                    HttpStatusCodes.BAD_REQUEST,
                    'Malformed Range header'
                )
            }

            const range =
                parsedRange instanceof Array ? parsedRange[0] : undefined

            if (range) {
                res.statusCode = 206
                res.setHeader('Content-Length', range.end - range.start + 1)
                res.setHeader(
                    'Content-Range',
                    'bytes ' + range.start + '-' + range.end + '/' + file.length
                )
            } else {
                res.setHeader('Content-Length', file.length)
            }

            file.select?.(
                range || {
                    start: 0,
                    end: Math.min(file.length - 1, STREAM_PREFETCH_BYTES),
                }
            )

            if (req.method === 'HEAD') {
                return res.end()
            }

            return pump(file.createReadStream(range), res, () => {
                file.stop()
            })
        }),
        createRoute('getStream2', async (req, res) => {
            const { torrent, ...query } = req.query

            return res.redirect(
                getRouteUrl('getStream', { torrent }, query),
                301
            )
        }),
        createRoute('getPlaylist', async (req, res) => {
            const domain = req.protocol + '://' + req.get('host')
            const { torrent: link, ...params } = parseParams({
                torrent: req.params.torrent,
                ...req.query,
            })

            const torrent = await client.addTorrent(link)
            const files = filterFiles(torrent.files, params).filter(
                (v) => v.type.includes('video') || v.type.includes('audio')
            )
            
            if (typeof req.socket.setTimeout === 'function') {
                req.socket.setTimeout(STREAM_SOCKET_TIMEOUT_MS)
            }

            res.attachment(torrent.name + `.m3u`)

            // Enhanced M3U format with track information
            const m3uContent = [
                '#EXTM3U',
                '#EXT-X-VERSION:3',
                `#EXT-X-PLAYLIST-TYPE:VOD`,
            ]

            files.forEach((f) => {
                const streamUrl = `${domain}${getSteamUrl(link, f.path, encodeToken)}`
                const duration = -1 // Unknown duration for torrents
                
                // Add EXTINF with file info
                m3uContent.push(`#EXTINF:${duration},${f.name}`)
                
                // Add extended properties for media players
                m3uContent.push(`#EXT-X-MEDIA-INFO:${JSON.stringify({
                    name: f.name,
                    path: f.path,
                    size: f.length,
                    type: f.type,
                })}`)
                
                m3uContent.push(streamUrl)
            })

            return res.send(m3uContent.join('\n'))
        }),
        createRoute('getPlaylist2', async (req, res) => {
            const { torrent, ...query } = req.query

            return res.redirect(
                getRouteUrl('getPlaylist', { torrent }, query),
                301
            )
        }),
    ]
}

function getInlineDisposition(fileName: string): string {
    return `inline; filename*=UTF-8''${encodeURIComponent(fileName)}`
}
