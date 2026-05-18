import React, {
    useCallback,
    useEffect,
    useMemo,
    useRef,
    memo,
    useState,
} from 'react'
import { Alert, Button, ListGroup } from 'react-bootstrap'
import { formatBytes } from 'common-stuff'
import videojs from 'video.js'
import { apiDomain } from 'config'

// Lazy load Chromecast plugin only when needed
let chromecastLoaded = false
let dlnaButtonRegistered = false
let manualTrackButtonsRegistered = false
const AUTOPLAY_NEXT_KEY = 'torrent-stream-player-autoplay-next'
const NO_SUBTITLES: SubtitleTrack[] = []
const HLS_STATUS_RETRY_MS = 2000

type HlsPlaybackStatus = {
    torrent: {
        name: string
        downloaded: number
        uploaded: number
        progress: number
        downloadSpeed: number
        uploadSpeed: number
        peers: number
        connections?: Array<{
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
        }>
    }
    file: {
        name: string
        path: string
        size: number
        downloaded: number
        progress: number
    }
    hls: {
        jobId: string
        active: boolean
        ffmpegRunning: boolean
        elapsedMs: number
        playlistReady: boolean
        playlists: number
        segments: number
        segmentBytes: number
    }
}

type MediaProbeTrack = {
    index: number
    type: 'video' | 'audio' | 'subtitle'
    codec?: string
    language?: string
    title?: string
    channels?: number
}

export interface SubtitleTrack {
    id: string
    name: string
    language?: string
    url?: string
}

export interface MediaQueueItem {
    name: string
    path: string
    type: string
    url: string
}

export const VideoPlayerWidget = memo(
    ({
        url,
        type,
        name,
        currentPath,
        playlist = [],
        subtitleTracks = NO_SUBTITLES,
        bearer,
        onFileChange,
    }: {
        url: string
        type: string
        name?: string
        currentPath?: string
        playlist?: MediaQueueItem[]
        subtitleTracks?: SubtitleTrack[]
        bearer?: string
        onFileChange?: (file: MediaQueueItem) => void
    }) => {
        const ref = useRef<HTMLVideoElement>(null)
        const playerRef = useRef<any>(null)
        const [useHlsPlayback, setUseHlsPlayback] = useState(false)
        const [hlsReady, setHlsReady] = useState(true)
        const [hlsStatus, setHlsStatus] = useState('')
        const [hlsPlaybackStatus, setHlsPlaybackStatus] =
            useState<HlsPlaybackStatus>()
        const [streamPlaybackStatus, setStreamPlaybackStatus] =
            useState<HlsPlaybackStatus>()
        const [mediaTracks, setMediaTracks] = useState<MediaProbeTrack[]>([])
        const [hlsAudioIndex, setHlsAudioIndex] = useState(0)
        const [audioTracks, setAudioTracks] = useState<
            Array<{ label: string; enabled: boolean }>
        >([])
        const [subtitleTracksState, setSubtitleTracksState] = useState<
            Array<{ label: string; mode: string }>
        >([])
        const [selectedAudioIndex, setSelectedAudioIndex] = useState<number>(-1)
        const [selectedSubtitleIndex, setSelectedSubtitleIndex] =
            useState<number>(-1)

        const queue = useMemo(
            () =>
                playlist.length > 0
                    ? playlist
                    : [
                          {
                              name: name || url,
                              path: currentPath || url,
                              type,
                              url,
                          },
                      ],
            [currentPath, name, playlist, type, url]
        )

        const currentIndex = useMemo(() => {
            const index = queue.findIndex((item) =>
                currentPath ? item.path === currentPath : item.url === url
            )

            return index >= 0 ? index : 0
        }, [currentPath, queue, url])

        const currentItem = queue[currentIndex]

        const updateTrackState = useCallback(() => {
            const player = playerRef.current
            if (!player) {
                setAudioTracks([])
                setSubtitleTracksState([])
                setSelectedAudioIndex(-1)
                setSelectedSubtitleIndex(-1)
                return
            }

            const audioList = player.audioTracks ? player.audioTracks() : null
            const subtitleList = player.textTracks ? player.textTracks() : null

            if (audioList && typeof audioList.length === 'number') {
                const audios: Array<{ label: string; enabled: boolean }> = []
                let selectedAudio = -1
                for (let i = 0; i < audioList.length; i++) {
                    const track = audioList[i]
                    const label =
                        track.label || track.language || `Áudio ${i + 1}`
                    audios.push({
                        label,
                        enabled: Boolean(track.enabled),
                    })
                    if (track.enabled) {
                        selectedAudio = i
                    }
                }
                setAudioTracks(audios)
                setSelectedAudioIndex(
                    selectedAudio >= 0
                        ? selectedAudio
                        : audios.length > 0
                        ? 0
                        : -1
                )
            } else {
                setAudioTracks([])
                setSelectedAudioIndex(-1)
            }

            if (subtitleList && typeof subtitleList.length === 'number') {
                const subtitles: Array<{ label: string; mode: string }> = []
                let selectedSubtitle = -1
                for (let i = 0; i < subtitleList.length; i++) {
                    const track = subtitleList[i]
                    const label =
                        track.label || track.language || `Legenda ${i + 1}`
                    subtitles.push({
                        label,
                        mode: track.mode || 'disabled',
                    })
                    if (track.mode === 'showing') {
                        selectedSubtitle = i
                    }
                }
                setSubtitleTracksState(subtitles)
                setSelectedSubtitleIndex(selectedSubtitle)
            } else {
                setSubtitleTracksState([])
                setSelectedSubtitleIndex(-1)
            }
        }, [])

        const selectAudioTrack = useCallback(
            (index: number) => {
                const player = playerRef.current
                if (!player || !player.audioTracks) {
                    return
                }

                const tracks = player.audioTracks()
                if (!tracks || typeof tracks.length !== 'number') {
                    return
                }

                for (let i = 0; i < tracks.length; i++) {
                    tracks[i].enabled = i === index
                }
                setSelectedAudioIndex(index)
                updateTrackState()
            },
            [updateTrackState]
        )

        const selectSubtitleTrack = useCallback(
            (index: number) => {
                const player = playerRef.current
                if (!player || !player.textTracks) {
                    return
                }

                const tracks = player.textTracks()
                if (!tracks || typeof tracks.length !== 'number') {
                    return
                }

                for (let i = 0; i < tracks.length; i++) {
                    tracks[i].mode = i === index ? 'showing' : 'disabled'
                }
                setSelectedSubtitleIndex(index)
                updateTrackState()
            },
            [updateTrackState]
        )
        const hasNext = currentIndex + 1 < queue.length
        const hasPrevious = currentIndex > 0
        const playbackItem = useMemo(
            () =>
                useHlsPlayback
                    ? {
                          ...currentItem,
                          type: 'application/vnd.apple.mpegurl',
                          url: getHlsUrl(currentItem.url, hlsAudioIndex),
                      }
                    : currentItem,
            [currentItem, hlsAudioIndex, useHlsPlayback]
        )
        const browserPlayback = useMemo(
            () =>
                useHlsPlayback
                    ? { supported: true }
                    : getBrowserPlaybackSupport(currentItem),
            [currentItem, useHlsPlayback]
        )

        useEffect(() => {
            setUseHlsPlayback(false)
            setHlsPlaybackStatus(undefined)
            setStreamPlaybackStatus(undefined)
            setMediaTracks([])
            setHlsAudioIndex(0)
        }, [currentItem.path])

        useEffect(() => {
            let cancelled = false

            const loadMediaTracks = async () => {
                try {
                    const response = await fetch(
                        getHlsTracksUrl(currentItem.url),
                        {
                            cache: 'no-store',
                            headers: buildAuthHeaders(bearer),
                        }
                    )

                    if (!cancelled && response.ok) {
                        const payload = (await response.json()) as {
                            tracks?: MediaProbeTrack[]
                        }
                        setMediaTracks(payload.tracks || [])
                    }
                } catch {
                    if (!cancelled) {
                        setMediaTracks([])
                    }
                }
            }

            loadMediaTracks()

            return () => {
                cancelled = true
            }
        }, [bearer, currentItem.url])

        useEffect(() => {
            if (useHlsPlayback) {
                return
            }

            let cancelled = false
            let timeout: ReturnType<typeof setTimeout> | undefined

            const checkStatus = async () => {
                try {
                    const response = await fetch(
                        getHlsStatusUrl(currentItem.url, hlsAudioIndex),
                        {
                            cache: 'no-store',
                            headers: buildAuthHeaders(bearer),
                        }
                    )

                    if (cancelled) {
                        return
                    }

                    if (response.ok) {
                        setStreamPlaybackStatus(
                            (await response.json()) as HlsPlaybackStatus
                        )
                    }
                } catch {
                    if (!cancelled) {
                        setStreamPlaybackStatus(undefined)
                    }
                }

                if (!cancelled) {
                    timeout = setTimeout(checkStatus, HLS_STATUS_RETRY_MS)
                }
            }

            checkStatus()

            return () => {
                cancelled = true
                if (timeout) {
                    clearTimeout(timeout)
                }
            }
        }, [bearer, currentItem.url, hlsAudioIndex, useHlsPlayback])

        useEffect(() => {
            if (!browserPlayback.supported && !useHlsPlayback) {
                setUseHlsPlayback(true)
            }
        }, [browserPlayback.supported, useHlsPlayback])

        useEffect(() => {
            if (!useHlsPlayback) {
                setHlsReady(true)
                setHlsStatus('')
                setHlsPlaybackStatus(undefined)
                return
            }

            let cancelled = false
            let timeout: ReturnType<typeof setTimeout> | undefined
            const started = Date.now()

            const startPlaylist = async () => {
                try {
                    const response = await fetch(playbackItem.url, {
                        cache: 'no-store',
                        headers: buildAuthHeaders(bearer),
                    })

                    if (!response.ok && !cancelled) {
                        sendClientLog(
                            bearer,
                            'warn',
                            'hls-player',
                            'HLS playlist not ready',
                            {
                                elapsedMs: Date.now() - started,
                                status: response.status,
                                url: playbackItem.url,
                            }
                        )
                    }
                } catch (err) {
                    if (!cancelled) {
                        sendClientLog(
                            bearer,
                            'warn',
                            'hls-player',
                            'HLS playlist not ready',
                            {
                                elapsedMs: Date.now() - started,
                                error:
                                    err instanceof Error
                                        ? err.message
                                        : String(err),
                                url: playbackItem.url,
                            }
                        )
                    }
                }
            }

            const checkStatus = async () => {
                setHlsReady(false)
                setHlsStatus('Preparando HLS...')

                try {
                    const response = await fetch(
                        getHlsStatusUrl(currentItem.url),
                        {
                            cache: 'no-store',
                            headers: buildAuthHeaders(bearer),
                        }
                    )

                    if (cancelled) {
                        return
                    }

                    if (response.ok) {
                        const status =
                            (await response.json()) as HlsPlaybackStatus
                        setHlsPlaybackStatus(status)
                        setStreamPlaybackStatus(status)

                        if (status.hls.playlistReady) {
                            setHlsReady(true)
                            setHlsStatus('')
                            sendClientLog(
                                bearer,
                                'info',
                                'hls-player',
                                'HLS playlist ready',
                                {
                                    elapsedMs: Date.now() - started,
                                    url: playbackItem.url,
                                }
                            )
                            return
                        }

                        setHlsStatus(
                            `Preparando HLS... ${Math.round(
                                status.hls.elapsedMs / 1000
                            )}s`
                        )
                    } else {
                        setHlsStatus(
                            `Preparando HLS... ${Math.round(
                                (Date.now() - started) / 1000
                            )}s`
                        )
                    }
                } catch (err) {
                    if (!cancelled) {
                        setHlsStatus('Preparando HLS... aguardando servidor')
                    }
                }

                if (!cancelled) {
                    timeout = setTimeout(checkStatus, HLS_STATUS_RETRY_MS)
                }
            }

            sendClientLog(
                bearer,
                'info',
                'hls-player',
                'Waiting for HLS playlist',
                {
                    url: playbackItem.url,
                }
            )
            startPlaylist()
            checkStatus()

            return () => {
                cancelled = true
                if (timeout) {
                    clearTimeout(timeout)
                }
            }
        }, [
            bearer,
            currentItem.url,
            hlsAudioIndex,
            playbackItem.url,
            useHlsPlayback,
        ])

        const serverAudioTracks = useMemo(
            () => mediaTracks.filter((track) => track.type === 'audio'),
            [mediaTracks]
        )
        const serverSubtitleTracks = useMemo(
            () => mediaTracks.filter((track) => track.type === 'subtitle'),
            [mediaTracks]
        )

        const handleAudioSelect = useCallback(
            (value: number) => {
                if (audioTracks.length > 0) {
                    selectAudioTrack(value)
                    return
                }

                setHlsAudioIndex(Math.max(value, 0))
                setUseHlsPlayback(true)
            },
            [audioTracks.length, selectAudioTrack]
        )

        const playItem = useCallback(
            (item?: MediaQueueItem) => {
                if (!item) {
                    return
                }

                if (onFileChange) {
                    window.sessionStorage.setItem(AUTOPLAY_NEXT_KEY, '1')
                    onFileChange(item)
                    return
                }

                const player = playerRef.current
                if (player) {
                    player.src({ src: item.url, type: item.type })
                    player.play()
                }
            },
            [onFileChange]
        )

        useEffect(() => {
            if (useHlsPlayback && !hlsReady) {
                return
            }

            if (ref.current) {
                registerDlnaButton()
                registerManualTrackButtons()
                if (!chromecastLoaded) {
                    try {
                        ;(window as any).videojs = videojs
                        const chromecast = require('@silvermine/videojs-chromecast/dist/silvermine-videojs-chromecast.js')
                        if (typeof chromecast === 'function') {
                            chromecast(videojs)
                            chromecastLoaded = true
                        }
                    } catch (err) {
                        console.warn('Failed to load Chromecast plugin:', err)
                    }
                }

                const v = videojs(ref.current, {
                    controls: true,
                    autoplay: false,
                    sources: [
                        {
                            type: playbackItem.type,
                            src: playbackItem.url,
                        },
                    ],
                    fluid: true,
                    preload: 'auto',
                    playsinline: true,
                    techOrder: ['chromecast', 'html5'],
                    html5: {
                        nativeAudioTracks: true,
                        nativeVideoTracks: true,
                        nativeTextTracks: true,
                        vhs: {
                            overrideNative: false,
                            enableLowInitialPlaylist: false,
                        },
                    },
                    controlBar: {
                        children: [
                            'playToggle',
                            'volumePanel',
                            'currentTimeDisplay',
                            'timeDivider',
                            'durationDisplay',
                            'progressControl',
                            'remainingTimeDisplay',
                            'playbackRateMenuButton',
                            'manualAudioButton',
                            'manualSubtitleButton',
                            'audioTrackButton',
                            'subsCapsButton',
                            'dlnaCastButton',
                            'fullscreenToggle',
                        ],
                    },
                    plugins: {
                        chromecast: {
                            buttonPositionIndex: 2,
                        },
                    },
                    ...{
                        userActions: {
                            doubleClick: true,
                            hotkeys: true,
                        },
                    },
                })
                playerRef.current = v
                ;(v as any).dlnaCastSource = {
                    name: currentItem.name,
                    type: currentItem.type,
                    url: currentItem.url,
                    bearer,
                }

                if (useHlsPlayback) {
                    sendClientLog(
                        bearer,
                        'info',
                        'hls-player',
                        'HLS source selected',
                        {
                            name: currentItem.name,
                            type: playbackItem.type,
                            url: playbackItem.url,
                        }
                    )
                }

                const updateTracksOnPlayer = () => {
                    updateTrackState()
                }

                v.on('loadedmetadata', updateTracksOnPlayer)
                v.on('loadeddata', updateTracksOnPlayer)
                v.ready(updateTracksOnPlayer)

                const logPlayerEvent = (
                    eventName: string,
                    level: 'debug' | 'info' | 'warn' | 'error' = 'debug'
                ) => {
                    if (!useHlsPlayback) {
                        return
                    }

                    const error = v.error?.()
                    sendClientLog(bearer, level, 'hls-player', eventName, {
                        currentTime: v.currentTime?.(),
                        readyState: ref.current?.readyState,
                        networkState: ref.current?.networkState,
                        error: error
                            ? {
                                  code: error.code,
                                  message: error.message,
                              }
                            : undefined,
                        src: playbackItem.url,
                    })
                }

                v.on('loadstart', () => logPlayerEvent('loadstart'))
                v.on('loadedmetadata', () =>
                    logPlayerEvent('loadedmetadata', 'info')
                )
                v.on('canplay', () => logPlayerEvent('canplay', 'info'))
                v.on('playing', () => logPlayerEvent('playing', 'info'))
                v.on('waiting', () => logPlayerEvent('waiting', 'warn'))
                v.on('stalled', () => logPlayerEvent('stalled', 'warn'))
                v.on('error', () => logPlayerEvent('video.js error', 'error'))

                const shouldAutoplay =
                    window.sessionStorage.getItem(AUTOPLAY_NEXT_KEY) === '1'
                window.sessionStorage.removeItem(AUTOPLAY_NEXT_KEY)

                if (shouldAutoplay) {
                    v.ready(() => {
                        const promise = v.play()
                        if (promise && typeof promise.catch === 'function') {
                            promise.catch(() => undefined)
                        }
                    })
                }

                // Add text tracks for subtitles if available
                if (subtitleTracks.length > 0) {
                    subtitleTracks.forEach((track) => {
                        if (track.url) {
                            v.addRemoteTextTrack(
                                {
                                    kind: 'subtitles',
                                    src: track.url,
                                    srclang: track.language || 'en',
                                    label: track.name,
                                    default: false,
                                },
                                false
                            )
                        }
                    })
                }

                v.on('ended', () => {
                    const next = queue[currentIndex + 1]
                    if (next) {
                        playItem(next)
                    }
                })

                return () => {
                    playerRef.current = null
                    v.dispose()
                }
            }
        }, [
            bearer,
            currentIndex,
            currentItem,
            playItem,
            playbackItem,
            queue,
            subtitleTracks,
            updateTrackState,
            hlsReady,
            useHlsPlayback,
        ])

        return (
            <div className="video-player-widget">
                <div className="video-player-header">
                    <div className="video-player-info">
                        <div className="video-player-title">
                            {currentItem.name}
                        </div>
                        <div className="video-player-meta">
                            <span>{currentItem.type}</span>
                            {useHlsPlayback && <span>HLS</span>}
                            {!browserPlayback.supported && (
                                <span>Fallback MKV</span>
                            )}
                        </div>
                    </div>
                    <div className="video-player-actions">
                        <Button
                            variant="outline-light"
                            size="sm"
                            onClick={() => setUseHlsPlayback(!useHlsPlayback)}
                        >
                            {useHlsPlayback ? 'Direto' : 'HLS'}
                        </Button>
                        <Button
                            variant="outline-light"
                            size="sm"
                            as={'a'}
                            href={currentItem.url}
                            target="_blank"
                            rel="noreferrer"
                        >
                            Stream direto
                        </Button>
                        <Button
                            variant="outline-light"
                            size="sm"
                            as={'a'}
                            href={getPlaylistUrl(currentItem.url)}
                            target="_blank"
                            rel="noreferrer"
                        >
                            Playlist M3U
                        </Button>
                    </div>
                </div>

                {browserPlayback.supported && (!useHlsPlayback || hlsReady) ? (
                    <>
                        <div
                            className="video-player-frame"
                            data-vjs-player
                            key={playbackItem.url}
                        >
                            <video
                                ref={ref}
                                className="video-js vjs-theme-custom vjs-big-play-centered"
                                crossOrigin="anonymous"
                                {...{ 'x-webkit-airplay': 'allow' }}
                            ></video>
                        </div>
                        <StreamStatsPanel
                            mode={useHlsPlayback ? 'HLS' : 'Direto'}
                            status={
                                useHlsPlayback
                                    ? hlsPlaybackStatus
                                    : streamPlaybackStatus
                            }
                        />
                    </>
                ) : useHlsPlayback ? (
                    <HlsLoadingPanel
                        statusText={hlsStatus}
                        status={hlsPlaybackStatus}
                        streamUrl={currentItem.url}
                        bearer={bearer}
                        currentItem={currentItem}
                    />
                ) : (
                    <>
                        <div className="player-external-panel">
                            <div className="player-external-content">
                                <h4>MKV bruto não suportado pelo navegador</h4>
                                <p>
                                    Este arquivo parece ser MKV/Matroska. Para
                                    4K, HDR, HEVC e múltiplas trilhas de
                                    áudio/legenda, use um player externo ou
                                    envie para um dispositivo DLNA compatível.
                                </p>
                                <div className="player-external-actions">
                                    <Button
                                        variant="success"
                                        onClick={() => setUseHlsPlayback(true)}
                                    >
                                        Assistir HLS otimizado
                                    </Button>
                                    <Button
                                        as={'a'}
                                        href={currentItem.url}
                                        target="_blank"
                                        rel="noreferrer"
                                        variant="info"
                                    >
                                        Stream direto
                                    </Button>
                                    <Button
                                        as={'a'}
                                        href={getPlaylistUrl(currentItem.url)}
                                        target="_blank"
                                        rel="noreferrer"
                                        variant="info"
                                    >
                                        Playlist M3U
                                    </Button>
                                    <Button
                                        variant="info"
                                        onClick={() =>
                                            castDlnaSource({
                                                bearer,
                                                name: currentItem.name,
                                                type: currentItem.type,
                                                url: currentItem.url,
                                            })
                                        }
                                    >
                                        Enviar DLNA
                                    </Button>
                                </div>
                            </div>
                        </div>
                        <StreamStatsPanel
                            mode="Direto"
                            status={streamPlaybackStatus}
                        />
                    </>
                )}

                <div className="video-player-controls-panel">
                    <div className="video-player-control-row">
                        <div className="video-player-control-item">
                            <label>Áudio</label>
                            <select
                                className="video-player-select"
                                value={
                                    audioTracks.length > 0
                                        ? selectedAudioIndex
                                        : hlsAudioIndex
                                }
                                onChange={(event) =>
                                    handleAudioSelect(
                                        Number(event.target.value)
                                    )
                                }
                            >
                                {audioTracks.length === 0 &&
                                serverAudioTracks.length === 0 ? (
                                    <option value={-1}>Áudio automático</option>
                                ) : audioTracks.length > 0 ? (
                                    audioTracks.map((track, index) => (
                                        <option
                                            key={track.label + index}
                                            value={index}
                                        >
                                            {track.label}
                                            {track.enabled ? ' (ativo)' : ''}
                                        </option>
                                    ))
                                ) : (
                                    serverAudioTracks.map((track, index) => (
                                        <option
                                            key={`server-audio-${track.index}`}
                                            value={index}
                                        >
                                            {formatMediaTrackLabel(
                                                track,
                                                index,
                                                'Áudio'
                                            )}
                                        </option>
                                    ))
                                )}
                            </select>
                        </div>
                        <div className="video-player-control-item">
                            <label>Legendas</label>
                            <select
                                className="video-player-select"
                                value={selectedSubtitleIndex}
                                onChange={(event) =>
                                    selectSubtitleTrack(
                                        Number(event.target.value)
                                    )
                                }
                            >
                                <option value={-1}>Desativar legendas</option>
                                {subtitleTracksState.length > 0 &&
                                    subtitleTracksState.map((track, index) => (
                                        <option
                                            key={track.label + index}
                                            value={index}
                                        >
                                            {track.label}
                                            {track.mode === 'showing'
                                                ? ' (ativa)'
                                                : ''}
                                        </option>
                                    ))}
                                {subtitleTracksState.length === 0 &&
                                    serverSubtitleTracks.map((track, index) => (
                                        <option
                                            key={`server-subtitle-${track.index}`}
                                            value={-1}
                                            disabled
                                        >
                                            {formatMediaTrackLabel(
                                                track,
                                                index,
                                                'Legenda'
                                            )}
                                        </option>
                                    ))}
                            </select>
                        </div>
                        <div className="video-player-control-item video-player-control-cta">
                            <Button
                                variant="primary"
                                size="sm"
                                onClick={() =>
                                    setUseHlsPlayback((prev) => !prev)
                                }
                            >
                                {useHlsPlayback
                                    ? 'Usar stream direto'
                                    : 'Usar HLS'}
                            </Button>
                        </div>
                    </div>
                    <div className="video-player-control-note">
                        <span>
                            {audioTracks.length === 0
                                ? serverAudioTracks.length > 0
                                    ? 'Trilhas do arquivo detectadas pelo servidor; seleção usa HLS.'
                                    : 'Detecção de áudio não disponível automaticamente.'
                                : `Trilha de áudio: ${
                                      audioTracks[selectedAudioIndex]?.label ||
                                      'Automática'
                                  }`}
                        </span>
                        <span>
                            {subtitleTracksState.length === 0
                                ? serverSubtitleTracks.length > 0
                                    ? 'Legendas embutidas detectadas pelo servidor.'
                                    : 'Nenhuma legenda automática encontrada.'
                                : `Legenda: ${
                                      subtitleTracksState[selectedSubtitleIndex]
                                          ?.label || 'Desativado'
                                  }`}
                        </span>
                    </div>
                </div>

                {queue.length > 1 && (
                    <div className="player-queue mt-2">
                        <div className="d-flex flex-wrap align-items-center justify-content-between mb-2">
                            <span className="text-muted">
                                {currentIndex + 1} / {queue.length} -{' '}
                                {currentItem.name}
                            </span>
                            <span>
                                <Button
                                    variant="info"
                                    className="btn-simple mr-2"
                                    disabled={!hasPrevious}
                                    onClick={() =>
                                        playItem(queue[currentIndex - 1])
                                    }
                                >
                                    <i className="ti-angle-left" /> Anterior
                                </Button>
                                <Button
                                    variant="success"
                                    className="btn-simple"
                                    disabled={!hasNext}
                                    onClick={() =>
                                        playItem(queue[currentIndex + 1])
                                    }
                                >
                                    Próximo <i className="ti-angle-right" />
                                </Button>
                            </span>
                        </div>
                        <ListGroup
                            variant="flush"
                            className="player-queue-list"
                        >
                            {queue.map((item, index) => (
                                <ListGroup.Item
                                    key={item.path}
                                    action
                                    active={index === currentIndex}
                                    className="bg-transparent border-dark text-break"
                                    onClick={() => playItem(item)}
                                >
                                    {index + 1}. {item.name}
                                </ListGroup.Item>
                            ))}
                        </ListGroup>
                    </div>
                )}

                {/* Show info about alternative playback options for special formats */}
                {(currentItem.type === 'video/x-matroska' ||
                    currentItem.type === 'video/webm') && (
                    <Alert variant="info" className="mt-2">
                        <strong>Dica:</strong> MKV 4K/HDR roda no navegador
                        quando o dispositivo, o navegador e os codecs do arquivo
                        suportam esse formato. Para melhor compatibilidade com
                        áudio e legendas múltiplas, você pode usar a{' '}
                        <a
                            href={`${currentItem.url.replace(
                                '/stream/',
                                '/playlist/'
                            )}`}
                            target="_blank"
                            rel="noreferrer"
                        >
                            playlist M3U
                        </a>{' '}
                        em um player como{' '}
                        <a
                            href="https://www.videolan.org/vlc/"
                            target="_blank"
                            rel="noreferrer"
                        >
                            VLC
                        </a>
                        .
                    </Alert>
                )}
            </div>
        )
    }
)

function registerDlnaButton() {
    if (dlnaButtonRegistered) {
        return
    }

    const ButtonComponent = videojs.getComponent('Button')
    const DlnaCastButton = videojs.extend(ButtonComponent, {
        constructor: function constructor(
            this: any,
            player: any,
            options: any
        ) {
            ButtonComponent.apply(this, arguments as any)
            this.controlText('Enviar para DLNA')
            this.addClass('vjs-dlna-cast-button')
            this.el().innerHTML = [
                '<span class="vjs-dlna-network-icon" aria-hidden="true">',
                '<span class="vjs-dlna-node vjs-dlna-node-main"></span>',
                '<span class="vjs-dlna-node vjs-dlna-node-left"></span>',
                '<span class="vjs-dlna-node vjs-dlna-node-right"></span>',
                '</span>',
            ].join('')
        },
        handleClick: async function handleClick(this: any) {
            const player = this.player()
            const source = player.dlnaCastSource
            if (!source?.url) {
                return
            }

            castDlnaSource(source)
        },
    })

    videojs.registerComponent('dlnaCastButton', DlnaCastButton)
    dlnaButtonRegistered = true
}

function registerManualTrackButtons() {
    if (manualTrackButtonsRegistered) {
        return
    }

    const ButtonComponent = videojs.getComponent('Button')

    const ManualAudioButton = videojs.extend(ButtonComponent, {
        constructor: function constructor(
            this: any,
            player: any,
            options: any
        ) {
            ButtonComponent.apply(this, arguments as any)
            this.controlText('Áudio')
            this.addClass('vjs-audio-manual-button')
            this.el().innerHTML = '<span aria-hidden="true">A</span>'
        },
        handleClick: function handleClick(this: any) {
            const player = this.player()
            const audioTracks = player.audioTracks ? player.audioTracks() : null
            if (!audioTracks || audioTracks.length === 0) {
                window.alert('Nenhuma trilha de áudio detectada.')
                return
            }

            const options = []
            for (let i = 0; i < audioTracks.length; i++) {
                const track = audioTracks[i]
                const label = track.label || track.language || `Áudio ${i + 1}`
                options.push(
                    `${i + 1}. ${label}${track.enabled ? ' (selecionada)' : ''}`
                )
            }

            const selected = Number(
                window.prompt(
                    `Escolha a trilha de áudio:\n${options.join('\n')}`,
                    '1'
                )
            )
            if (Number.isNaN(selected)) {
                return
            }

            const index = selected - 1
            if (index < 0 || index >= audioTracks.length) {
                return
            }

            for (let i = 0; i < audioTracks.length; i++) {
                audioTracks[i].enabled = i === index
            }
        },
    })

    const ManualSubtitleButton = videojs.extend(ButtonComponent, {
        constructor: function constructor(
            this: any,
            player: any,
            options: any
        ) {
            ButtonComponent.apply(this, arguments as any)
            this.controlText('Legendas')
            this.addClass('vjs-subtitle-manual-button')
            this.el().innerHTML = '<span aria-hidden="true">CC</span>'
        },
        handleClick: function handleClick(this: any) {
            const player = this.player()
            const textTracks = player.textTracks ? player.textTracks() : null
            if (!textTracks || textTracks.length === 0) {
                window.alert('Nenhuma legenda detectada.')
                return
            }

            const options = ['0. Desativar legendas']
            for (let i = 0; i < textTracks.length; i++) {
                const track = textTracks[i]
                const label =
                    track.label || track.language || `Legenda ${i + 1}`
                options.push(
                    `${i + 1}. ${label}${
                        track.mode === 'showing' ? ' (ativa)' : ''
                    }`
                )
            }

            const selected = Number(
                window.prompt(`Escolha a legenda:\n${options.join('\n')}`, '0')
            )
            if (Number.isNaN(selected)) {
                return
            }

            const index = selected - 1
            for (let i = 0; i < textTracks.length; i++) {
                textTracks[i].mode = i === index ? 'showing' : 'disabled'
            }
        },
    })

    videojs.registerComponent('manualAudioButton', ManualAudioButton)
    videojs.registerComponent('manualSubtitleButton', ManualSubtitleButton)
    manualTrackButtonsRegistered = true
}

function getBrowserPlaybackSupport(item: MediaQueueItem): {
    supported: boolean
} {
    const video = document.createElement('video')
    const extension = item.name.split('.').pop()?.toLowerCase()

    if (extension === 'mkv' || item.type === 'video/x-matroska') {
        return { supported: Boolean(video.canPlayType('video/x-matroska')) }
    }

    return {
        supported: !item.type || Boolean(video.canPlayType(item.type)),
    }
}

function getPlaylistUrl(streamUrl: string): string {
    return streamUrl.replace('/stream/', '/playlist/')
}

function getHlsUrl(streamUrl: string, audioIndex = 0): string {
    const parsed = new URL(streamUrl, apiDomain)
    parsed.pathname = parsed.pathname.replace('/stream/', '/hls/')
    parsed.pathname = `${parsed.pathname.replace(/\/$/, '')}/master.m3u8`
    parsed.searchParams.set('audioIndex', String(audioIndex))
    return `${parsed.pathname}${parsed.search}`
}

function getHlsStatusUrl(streamUrl: string, audioIndex = 0): string {
    const parsed = new URL(streamUrl, apiDomain)
    parsed.pathname = parsed.pathname.replace('/stream/', '/hls/')
    parsed.pathname = `${parsed.pathname.replace(/\/$/, '')}/status`
    parsed.searchParams.set('audioIndex', String(audioIndex))
    return `${parsed.pathname}${parsed.search}`
}

function getHlsTracksUrl(streamUrl: string): string {
    const parsed = new URL(streamUrl, apiDomain)
    parsed.pathname = parsed.pathname.replace('/stream/', '/hls/')
    parsed.pathname = `${parsed.pathname.replace(/\/$/, '')}/tracks`
    return `${parsed.pathname}${parsed.search}`
}

function formatMediaTrackLabel(
    track: MediaProbeTrack,
    index: number,
    fallback: string
): string {
    const parts = [
        track.title || `${fallback} ${index + 1}`,
        track.language,
        track.codec,
        track.channels ? `${track.channels} canais` : undefined,
    ].filter(Boolean)

    return parts.join(' - ')
}

function HlsLoadingPanel({
    bearer,
    currentItem,
    status,
    statusText,
    streamUrl,
}: {
    bearer?: string
    currentItem: MediaQueueItem
    status?: HlsPlaybackStatus
    statusText: string
    streamUrl: string
}): JSX.Element {
    const progress = status
        ? Math.max(
              status.file.progress || 0,
              status.torrent.progress || 0,
              status.hls.segments > 0 ? 0.03 : 0
          )
        : 0
    const percent = Math.max(0, Math.min(progress * 100, 100))

    return (
        <div className="hls-loading-panel">
            <div className="hls-loading-content">
                <div className="hls-loading-ring">
                    <span>{percent.toFixed(percent >= 10 ? 0 : 1)}%</span>
                </div>
                <h4>{statusText || 'Preparando HLS...'}</h4>
                <div className="hls-loading-bar">
                    <div style={{ width: `${percent}%` }} />
                </div>
                <div className="hls-loading-stats">
                    <HlsLoadingStat
                        label="Peers"
                        value={status ? String(status.torrent.peers) : '-'}
                    />
                    <HlsLoadingStat
                        label="Download"
                        value={
                            status
                                ? `${formatBytes(
                                      status.torrent.downloadSpeed
                                  )}/s`
                                : '-'
                        }
                    />
                    <HlsLoadingStat
                        label="Baixado"
                        value={
                            status
                                ? `${formatBytes(
                                      status.file.downloaded ||
                                          status.torrent.downloaded
                                  )} / ${formatBytes(status.file.size)}`
                                : '-'
                        }
                    />
                    <HlsLoadingStat
                        label="Upload"
                        value={
                            status
                                ? `${formatBytes(
                                      status.torrent.uploadSpeed
                                  )}/s`
                                : '-'
                        }
                    />
                    <HlsLoadingStat
                        label="HLS"
                        value={
                            status
                                ? `${
                                      status.hls.segments
                                  } segmentos (${formatBytes(
                                      status.hls.segmentBytes
                                  )})`
                                : '-'
                        }
                    />
                    <HlsLoadingStat
                        label="ffmpeg"
                        value={
                            status
                                ? status.hls.ffmpegRunning
                                    ? 'rodando'
                                    : 'aguardando'
                                : '-'
                        }
                    />
                    <HlsLoadingStat
                        label="Tempo"
                        value={
                            status
                                ? `${Math.round(status.hls.elapsedMs / 1000)}s`
                                : '-'
                        }
                    />
                </div>
                <div className="player-external-actions">
                    <Button
                        as={'a'}
                        href={streamUrl}
                        target="_blank"
                        rel="noreferrer"
                        variant="info"
                    >
                        Stream direto
                    </Button>
                    <Button
                        variant="info"
                        onClick={() =>
                            castDlnaSource({
                                bearer,
                                name: currentItem.name,
                                type: currentItem.type,
                                url: streamUrl,
                            })
                        }
                    >
                        Enviar DLNA
                    </Button>
                </div>
            </div>
        </div>
    )
}

function HlsLoadingStat({
    label,
    value,
}: {
    label: string
    value: string
}): JSX.Element {
    return (
        <div className="hls-loading-stat">
            <span>{label}</span>
            <strong>{value}</strong>
        </div>
    )
}

function StreamStatsPanel({
    mode,
    status,
}: {
    mode: string
    status?: HlsPlaybackStatus
}): JSX.Element {
    const connections = status?.torrent.connections || []
    const percent = status
        ? Math.max(
              status.file.progress || 0,
              status.torrent.progress || 0
          ) * 100
        : 0

    return (
        <div className="stream-stats-panel">
            <div className="stream-stats-main">
                <div>
                    <span>Modo</span>
                    <strong>{mode}</strong>
                </div>
                <div>
                    <span>Progresso</span>
                    <strong>{Math.min(percent, 100).toFixed(1)}%</strong>
                </div>
                <div>
                    <span>Peers</span>
                    <strong>{status ? status.torrent.peers : '-'}</strong>
                </div>
                <div>
                    <span>Download</span>
                    <strong>
                        {status
                            ? `${formatBytes(status.torrent.downloadSpeed)}/s`
                            : '-'}
                    </strong>
                </div>
                <div>
                    <span>Upload</span>
                    <strong>
                        {status
                            ? `${formatBytes(status.torrent.uploadSpeed)}/s`
                            : '-'}
                    </strong>
                </div>
                <div>
                    <span>Baixado</span>
                    <strong>
                        {status
                            ? `${formatBytes(
                                  status.file.downloaded ||
                                      status.torrent.downloaded
                              )} / ${formatBytes(status.file.size)}`
                            : '-'}
                    </strong>
                </div>
            </div>
            <div className="stream-peer-list">
                {connections.length > 0 ? (
                    connections.slice(0, 6).map((peer, index) => (
                        <div
                            className="stream-peer-row"
                            key={`${peer.address}:${peer.port || index}`}
                        >
                            <span>
                                {peer.address}
                                {peer.port ? `:${peer.port}` : ''}
                            </span>
                            <strong>
                                {formatBytes(peer.downloadSpeed)}/s
                                {peer.peerChoking ? ' bloqueado' : ''}
                                {typeof peer.requests === 'number'
                                    ? ` req ${peer.requests}`
                                    : ''}
                            </strong>
                        </div>
                    ))
                ) : (
                    <div className="stream-peer-row stream-peer-row-empty">
                        <span>Conexões</span>
                        <strong>aguardando peers com peças</strong>
                    </div>
                )}
            </div>
        </div>
    )
}

function buildAuthHeaders(
    bearer?: string
): Record<string, string> | undefined {
    return bearer ? { Authorization: `Bearer ${bearer}` } : undefined
}

function sendClientLog(
    bearer: string | undefined,
    level: 'debug' | 'info' | 'warn' | 'error',
    scope: string,
    message: string,
    details?: Record<string, unknown>
): void {
    fetch(`${apiDomain}/api/logs/client`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}),
        },
        body: JSON.stringify({
            level,
            scope,
            message,
            details,
        }),
    }).catch(() => undefined)
}

async function castDlnaSource(source: {
    bearer?: string
    name: string
    type: string
    url: string
}): Promise<void> {
    try {
        const requestHeaders = source.bearer
            ? { Authorization: `Bearer ${source.bearer}` }
            : undefined
        const devicesResponse = await fetchDlna('devices', {
            headers: requestHeaders,
        })
        if (!devicesResponse.ok) {
            throw new Error(await readResponseError(devicesResponse))
        }

        const devices = await readDlnaDevices(devicesResponse)
        if (!devices.length) {
            window.alert('Nenhum dispositivo DLNA encontrado na rede.')
            return
        }

        const selectedIndex =
            devices.length === 1
                ? 0
                : Number(
                      window.prompt(
                          [
                              'Escolha o dispositivo DLNA:',
                              ...devices.map(
                                  (device: any, index: number) =>
                                      `${index + 1}. ${device.name}`
                              ),
                          ].join('\n'),
                          '1'
                      )
                  ) - 1

        const device = devices[selectedIndex]
        if (!device) {
            return
        }

        const castResponse = await fetchDlna('cast', {
            method: 'POST',
            headers: {
                ...requestHeaders,
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({
                deviceId: device.id,
                url: new URL(source.url, apiDomain).href,
                title: source.name,
                type: source.type,
            }),
        })

        if (!castResponse.ok) {
            throw new Error(await readResponseError(castResponse))
        }
    } catch (err) {
        window.alert(
            `Falha ao enviar para DLNA: ${
                err instanceof Error ? err.message : err
            }`
        )
    }
}

async function fetchDlna(path: string, init?: RequestInit): Promise<Response> {
    const response = await fetch(`${apiDomain}/api/dlna/${path}`, init)
    if (await isDlnaApiResponse(response)) {
        return response
    }

    const fallbackResponse = await fetch(`${apiDomain}/dlna/${path}`, init)
    if (await isDlnaApiResponse(fallbackResponse)) {
        return fallbackResponse
    }

    throw new Error(
        'Rotas DLNA não encontradas no servidor. Atualize/reinicie o backend em execução.'
    )
}

async function isDlnaApiResponse(response: Response): Promise<boolean> {
    const contentType = response.headers.get('content-type') || ''

    if (contentType.includes('text/html')) {
        return false
    }

    if (response.status === 404) {
        return false
    }

    return true
}

async function readDlnaDevices(response: Response): Promise<any[]> {
    const contentType = response.headers.get('content-type') || ''

    if (!contentType.includes('application/json')) {
        throw new Error(
            'O servidor respondeu HTML em vez de JSON. O backend em execução ainda não carregou as rotas DLNA.'
        )
    }

    return response.json()
}

async function readResponseError(response: Response): Promise<string> {
    const contentType = response.headers.get('content-type') || ''

    if (contentType.includes('application/json')) {
        const data = await response.json()
        return data.error || data.message || JSON.stringify(data)
    }

    return response.text()
}
