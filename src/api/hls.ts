import { Router } from 'express'
import { spawn, ChildProcessWithoutNullStreams } from 'child_process'
import { createHash } from 'crypto'
import {
    existsSync,
    mkdirSync,
    readFileSync,
    readdirSync,
    rmSync,
    statSync,
} from 'fs'
import { join, resolve } from 'path'

import { Globals } from '../config'
import { filterFiles } from '../services/torrent-client'
import { verifyJwtToken } from '../helpers'

const HLS_WAIT_TIMEOUT_MS = 60 * 1000
const HLS_STALE_MS = 30 * 60 * 1000

type HlsParams = {
    torrent: string
    file?: string
    fileType?: string
    fileIndex?: number
    audioIndex?: number
    subtitleIndex?: number
}

type HlsJob = {
    id: string
    dir: string
    started: number
    updated: number
    process: ChildProcessWithoutNullStreams
}

type MediaTrack = {
    index: number
    type: string
    codec?: string
    language?: string
    title?: string
    channels?: number
}

const jobs = new Map<string, HlsJob>()

export function getHlsRouter({ config, client, logger }: Globals): Router {
    const router = Router()
    const encodeToken = config.security.streamApi.key || config.security.apiKey
    const hlsRoot = resolve(config.torrents.path, '.hls')

    mkdirSync(hlsRoot, { recursive: true })

    router.get('/hls/:torrent/master.m3u8', async (req, res) => {
        cleanupJobs()

        const params = parseParams(
            {
                torrent: req.params.torrent,
                ...req.query,
            },
            encodeToken,
            config.security.streamApi.maxAge
        )
        const torrent = await client.addTorrent(params.torrent)
        const files = filterFiles(torrent.files, params)
        const file = files[0]

        if (!file) {
            return res.status(404).send({ error: 'File not found' })
        }

        const jobId = getJobId(params)
        const jobDir = join(hlsRoot, jobId)
        const playlistPath = join(jobDir, 'master.m3u8')
        let job = jobs.get(jobId)
        logger.info(
            `[hls:${jobId}] master requested file=${
                params.file || 'auto'
            } fileIndex=${params.fileIndex || 'auto'} fileType=${
                params.fileType || 'auto'
            }`
        )

        if (!job || job.process.killed || job.process.exitCode !== null) {
            rmSync(jobDir, { recursive: true, force: true })
            mkdirSync(jobDir, { recursive: true })
            file.select?.({
                start: 0,
                end: Math.min(file.length - 1, 128 * 1024 * 1024),
            })
            logger.info(
                `[hls:${jobId}] selected ${file.name} size=${
                    file.length
                } type=${file.type || 'unknown'}`
            )

            const ffmpegArgs = [
                '-hide_banner',
                '-loglevel',
                'warning',
                '-fflags',
                '+genpts',
                '-i',
                'pipe:0',
                '-map',
                '0:v:0',
                '-map',
                `0:a:${params.audioIndex || 0}?`,
                '-c:v',
                'libx264',
                '-preset',
                'veryfast',
                '-tune',
                'zerolatency',
                '-pix_fmt',
                'yuv420p',
                '-vf',
                'scale=w=min(1920\\,iw):h=-2',
                '-force_key_frames',
                'expr:gte(t,n_forced*4)',
                '-crf',
                '22',
                '-maxrate',
                '12000k',
                '-bufsize',
                '24000k',
                '-c:a',
                'aac',
                '-b:a',
                '192k',
                '-ac',
                '2',
                '-sn',
                '-f',
                'hls',
                '-hls_time',
                '4',
                '-hls_list_size',
                '0',
                '-hls_playlist_type',
                'event',
                '-hls_flags',
                'append_list+omit_endlist+independent_segments',
                '-hls_segment_filename',
                join(jobDir, 'segment-%05d.ts'),
                playlistPath,
            ]
            logger.info(
                `[hls:${jobId}] starting ffmpeg ${ffmpegArgs.join(' ')}`
            )
            const ffmpeg = spawn('ffmpeg', ffmpegArgs)

            file.createReadStream().pipe(ffmpeg.stdin)
            ffmpeg.stderr.on('data', (chunk) => {
                String(chunk)
                    .split('\n')
                    .map((line) => line.trim())
                    .filter(Boolean)
                    .forEach((line) =>
                        logger.warn(`[hls:${jobId}] ffmpeg ${line}`)
                    )
            })
            ffmpeg.on('error', (err) => {
                logger.error(
                    `[hls:${jobId}] ffmpeg failed to start: ${err.message}`
                )
            })
            ffmpeg.on('exit', (code) => {
                if (code !== 0 && code !== null) {
                    logger.warn(`[hls:${jobId}] ffmpeg exited with ${code}`)
                } else {
                    logger.info(`[hls:${jobId}] ffmpeg exited cleanly`)
                }
            })

            job = {
                id: jobId,
                dir: jobDir,
                started: Date.now(),
                updated: Date.now(),
                process: ffmpeg,
            }
            jobs.set(jobId, job)
        }

        job.updated = Date.now()

        if (!(await waitForFile(playlistPath, HLS_WAIT_TIMEOUT_MS))) {
            logger.warn(
                `[hls:${jobId}] playlist not ready after ${HLS_WAIT_TIMEOUT_MS}ms elapsed=${
                    Date.now() - job.started
                }ms ${getHlsDirSummary(jobDir)}`
            )
            return res.status(503).send({
                error: 'HLS stream is still preparing, try again in a few seconds',
            })
        }

        logger.info(`[hls:${jobId}] playlist ready ${getHlsDirSummary(jobDir)}`)
        res.type('application/vnd.apple.mpegurl')
        res.setHeader('Cache-Control', 'no-store')
        return res.send(
            rewritePlaylistResourceUrls(playlistPath, req.originalUrl)
        )
    })

    router.get('/hls/:torrent/status', async (req, res) => {
        cleanupJobs()

        const params = parseParams(
            {
                torrent: req.params.torrent,
                ...req.query,
            },
            encodeToken,
            config.security.streamApi.maxAge
        )
        const torrent = await client.addTorrent(params.torrent)
        const files = filterFiles(torrent.files, params)
        const file = files[0]

        if (!file) {
            return res.status(404).send({ error: 'File not found' })
        }

        const jobId = getJobId(params)
        const jobDir = join(hlsRoot, jobId)
        const playlistPath = join(jobDir, 'master.m3u8')
        const job = jobs.get(jobId)
        const generated = getHlsGeneratedStats(jobDir, playlistPath)
        const fileDownloaded = file.getDownloaded?.() ?? 0
        const fileProgress =
            file.length > 0 ? Math.min(fileDownloaded / file.length, 1) : 0

        return res.send({
            torrent: {
                name: torrent.name,
                downloaded: torrent.getDownloaded(),
                uploaded: torrent.getUploaded(),
                progress: torrent.getProgress(),
                downloadSpeed: torrent.getDownloadSpeed(),
                uploadSpeed: torrent.getUploadSpeed(),
                peers: torrent.getNumPeers(),
                connections: torrent.getPeers?.() || [],
            },
            file: {
                name: file.name,
                path: file.path,
                size: file.length,
                downloaded: fileDownloaded,
                progress: fileProgress,
            },
            hls: {
                jobId,
                active: Boolean(job),
                ffmpegRunning: Boolean(
                    job && !job.process.killed && job.process.exitCode === null
                ),
                elapsedMs: job ? Date.now() - job.started : 0,
                playlistReady: generated.playlistReady,
                playlists: generated.playlists,
                segments: generated.segments,
                segmentBytes: generated.segmentBytes,
            },
        })
    })

    router.get('/hls/:torrent/tracks', async (req, res) => {
        const params = parseParams(
            {
                torrent: req.params.torrent,
                ...req.query,
            },
            encodeToken,
            config.security.streamApi.maxAge
        )
        const torrent = await client.addTorrent(params.torrent)
        const files = filterFiles(torrent.files, params)
        const file = files[0]

        if (!file) {
            return res.status(404).send({ error: 'File not found' })
        }

        file.select?.({
            start: 0,
            end: Math.min(file.length - 1, 128 * 1024 * 1024),
        })

        try {
            const tracks = await probeMediaTracks(file.createReadStream(), 30_000)
            return res.send({
                file: {
                    name: file.name,
                    path: file.path,
                    size: file.length,
                },
                tracks,
            })
        } catch (err) {
            logger.warn(
                `[hls:${getJobId(params)}] ffprobe failed ${
                    err instanceof Error ? err.message : String(err)
                }`
            )
            return res.status(503).send({
                error: 'Media tracks are not ready yet',
            })
        }
    })

    router.get('/hls/:torrent/:resource', async (req, res) => {
        const params = parseParams(
            {
                torrent: req.params.torrent,
                ...req.query,
            },
            encodeToken,
            config.security.streamApi.maxAge
        )
        const jobId = getJobId(params)
        const job = jobs.get(jobId)
        const resource = req.params.resource
        logger.info(`[hls:${jobId}] resource requested ${resource}`)

        if (!job) {
            logger.warn(
                `[hls:${jobId}] resource ${resource} requested without active job`
            )
            return res.status(404).send({ error: 'Resource not found' })
        }

        if (!/^[a-zA-Z0-9._-]+$/.test(resource)) {
            logger.warn(`[hls:${jobId}] invalid resource name ${resource}`)
            return res.status(400).send({ error: 'Invalid resource name' })
        }

        const filePath = join(job.dir, resource)
        if (!filePath.startsWith(job.dir) || !existsSync(filePath)) {
            logger.warn(
                `[hls:${jobId}] resource not found ${resource} ${getHlsDirSummary(
                    job.dir
                )}`
            )
            return res.status(404).send({ error: 'Resource not found' })
        }

        job.updated = Date.now()
        const ext = resource.split('.').pop()?.toLowerCase() || ''
        if (ext === 'm3u8') {
            res.type('application/vnd.apple.mpegurl')
        } else if (ext === 'ts') {
            res.type('video/mp2t')
        } else if (ext === 'vtt') {
            res.type('text/vtt')
        } else {
            res.type('application/octet-stream')
        }
        res.setHeader('Cache-Control', 'public, max-age=30')
        logger.info(
            `[hls:${jobId}] serving ${resource} bytes=${
                statSync(filePath).size
            }`
        )
        return res.sendFile(filePath)
    })

    return router

    function cleanupJobs(): void {
        const now = Date.now()
        jobs.forEach((job, id) => {
            if (now - job.updated < HLS_STALE_MS) {
                return
            }

            job.process.kill('SIGTERM')
            rmSync(job.dir, { recursive: true, force: true })
            logger.info(`[hls:${id}] cleaned stale job`)
            jobs.delete(id)
        })
    }
}

function rewritePlaylistResourceUrls(
    playlistPath: string,
    requestUrl: string
): string {
    const queryString = requestUrl.includes('?')
        ? requestUrl.slice(requestUrl.indexOf('?') + 1)
        : ''
    const playlist = readFileSync(playlistPath, 'utf8')

    if (!queryString) {
        return playlist
    }

    return playlist
        .split('\n')
        .map((line) => {
            const trimmed = line.trim()
            if (!trimmed || trimmed.startsWith('#') || trimmed.includes('?')) {
                return line
            }

            return `${line}?${queryString}`
        })
        .join('\n')
}

function getHlsDirSummary(dir: string): string {
    const stats = getHlsGeneratedStats(dir)

    return `playlists=${stats.playlists} segments=${stats.segments} subtitles=${stats.subtitles}`
}

function getHlsGeneratedStats(
    dir: string,
    playlistPath?: string
): {
    playlistReady: boolean
    playlists: number
    segments: number
    segmentBytes: number
    subtitles: number
} {
    if (!existsSync(dir)) {
        return {
            playlistReady: false,
            playlists: 0,
            segments: 0,
            segmentBytes: 0,
            subtitles: 0,
        }
    }

    const files = readdirSync(dir)
    const segments = files.filter((file) => file.endsWith('.ts'))
    const playlists = files.filter((file) => file.endsWith('.m3u8'))
    const subtitles = files.filter((file) => file.endsWith('.vtt'))
    const segmentBytes = segments.reduce(
        (total, file) => total + statSync(join(dir, file)).size,
        0
    )
    const playlistReady = Boolean(
        playlistPath &&
            existsSync(playlistPath) &&
            statSync(playlistPath).size > 0 &&
            segments.length > 0
    )

    return {
        playlistReady,
        playlists: playlists.length,
        segments: segments.length,
        segmentBytes,
        subtitles: subtitles.length,
    }
}

function parseParams(
    params: HlsParams,
    encodeToken: string | undefined,
    maxAge: string
): HlsParams {
    if (!encodeToken) {
        return params
    }

    const data = verifyJwtToken<HlsParams>(params.torrent, encodeToken, maxAge)
    if (!data) {
        throw new Error('Incorrect JWT encoding')
    }

    return data
}

function getJobId(params: HlsParams): string {
    return createHash('sha1')
        .update(
            JSON.stringify({
                torrent: params.torrent,
                file: params.file,
                fileType: params.fileType,
                fileIndex: params.fileIndex,
                audioIndex: params.audioIndex,
                subtitleIndex: params.subtitleIndex,
            })
        )
        .digest('hex')
}

function waitForFile(path: string, timeoutMs: number): Promise<boolean> {
    const started = Date.now()

    return new Promise((resolve) => {
        const tick = () => {
            if (existsSync(path) && statSync(path).size > 0) {
                resolve(true)
                return
            }

            if (Date.now() - started >= timeoutMs) {
                resolve(false)
                return
            }

            setTimeout(tick, 250)
        }

        tick()
    })
}

function probeMediaTracks(
    input: NodeJS.ReadableStream,
    timeoutMs: number
): Promise<MediaTrack[]> {
    return new Promise((resolve, reject) => {
        const ffprobe = spawn('ffprobe', [
            '-v',
            'error',
            '-print_format',
            'json',
            '-show_streams',
            '-i',
            'pipe:0',
        ])
        let output = ''
        let error = ''
        let settled = false
        const timeout = setTimeout(() => {
            finish(new Error('ffprobe timeout'))
        }, timeoutMs)

        const finish = (err?: Error) => {
            if (settled) {
                return
            }

            settled = true
            clearTimeout(timeout)
            input.unpipe(ffprobe.stdin)
            ffprobe.kill('SIGTERM')

            if (err) {
                reject(err)
                return
            }

            try {
                const parsed = JSON.parse(output)
                const streams = Array.isArray(parsed.streams)
                    ? parsed.streams
                    : []
                resolve(
                    streams
                        .filter((stream: any) =>
                            ['video', 'audio', 'subtitle'].includes(
                                stream.codec_type
                            )
                        )
                        .map((stream: any) => ({
                            index: stream.index,
                            type: stream.codec_type,
                            codec: stream.codec_name,
                            language: stream.tags?.language,
                            title: stream.tags?.title,
                            channels: stream.channels,
                        }))
                )
            } catch (parseErr) {
                reject(
                    parseErr instanceof Error
                        ? parseErr
                        : new Error(String(parseErr))
                )
            }
        }

        input.pipe(ffprobe.stdin)
        ffprobe.stdout.on('data', (chunk) => {
            output += String(chunk)
        })
        ffprobe.stderr.on('data', (chunk) => {
            error += String(chunk)
        })
        ffprobe.on('error', (err) => finish(err))
        ffprobe.on('exit', (code) => {
            if (code === 0) {
                finish()
            } else {
                finish(new Error(error.trim() || `ffprobe exited with ${code}`))
            }
        })
    })
}
