import React, { useCallback, useEffect, useMemo, useRef, memo } from 'react'
import { Alert, Button, ListGroup } from 'react-bootstrap'
import videojs from 'video.js'
import { apiDomain } from 'config'

// Lazy load Chromecast plugin only when needed
let chromecastLoaded = false
let dlnaButtonRegistered = false
const AUTOPLAY_NEXT_KEY = 'torrent-stream-player-autoplay-next'
const NO_SUBTITLES: SubtitleTrack[] = []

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

export const VideoPlayerWidget = memo(({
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

    const queue = useMemo(
        () =>
            playlist.length > 0
                ? playlist
                : [{ name: name || url, path: currentPath || url, type, url }],
        [currentPath, name, playlist, type, url]
    )

    const currentIndex = useMemo(() => {
        const index = queue.findIndex((item) =>
            currentPath ? item.path === currentPath : item.url === url
        )

        return index >= 0 ? index : 0
    }, [currentPath, queue, url])

    const currentItem = queue[currentIndex]
    const hasNext = currentIndex + 1 < queue.length
    const hasPrevious = currentIndex > 0

    const playItem = useCallback((item?: MediaQueueItem) => {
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
    }, [onFileChange])

    useEffect(() => {
        if (ref.current) {
            registerDlnaButton()

            // Lazy load Chromecast plugin on first use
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
                        type: currentItem.type,
                        src: currentItem.url,
                    },
                ],
                fluid: true,
                preload: 'auto',
                playsinline: true,
                techOrder: ['chromecast', 'html5'],
                html5: {
                    nativeAudioTracks: true,
                    nativeVideoTracks: true,
                    nativeTextTracks: false,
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
                        v.addRemoteTextTrack({
                            kind: 'subtitles',
                            src: track.url,
                            srclang: track.language || 'en',
                            label: track.name,
                            default: false,
                        }, false)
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
    }, [bearer, currentIndex, currentItem, playItem, queue, subtitleTracks])

    return (
        <>
            <div data-vjs-player key={currentItem.url}>
                <video
                    ref={ref}
                    className="video-js vjs-theme-custom vjs-big-play-centered"
                    crossOrigin="anonymous"
                ></video>
            </div>

            {queue.length > 1 && (
                <div className="player-queue mt-2">
                    <div className="d-flex flex-wrap align-items-center justify-content-between mb-2">
                        <span className="text-muted">
                            {currentIndex + 1} / {queue.length} - {currentItem.name}
                        </span>
                        <span>
                            <Button
                                variant="info"
                                className="btn-simple mr-2"
                                disabled={!hasPrevious}
                                onClick={() => playItem(queue[currentIndex - 1])}
                            >
                                <i className="ti-angle-left" /> Anterior
                            </Button>
                            <Button
                                variant="success"
                                className="btn-simple"
                                disabled={!hasNext}
                                onClick={() => playItem(queue[currentIndex + 1])}
                            >
                                Próximo <i className="ti-angle-right" />
                            </Button>
                        </span>
                    </div>
                    <ListGroup variant="flush" className="player-queue-list">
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
            {(currentItem.type === 'video/x-matroska' || currentItem.type === 'video/webm') && (
                <Alert variant="info" className="mt-2">
                    <strong>Dica:</strong> MKV 4K/HDR roda no navegador quando o dispositivo,
                    o navegador e os codecs do arquivo suportam esse formato. Para melhor
                    compatibilidade com áudio e legendas múltiplas, você pode usar a{' '}
                    <a href={`${currentItem.url.replace('/stream/', '/playlist/')}`} target="_blank" rel="noreferrer">
                        playlist M3U
                    </a>{' '}
                    em um player como{' '}
                    <a href="https://www.videolan.org/vlc/" target="_blank" rel="noreferrer">
                        VLC
                    </a>
                    .
                </Alert>
            )}
        </>
    )
})

function registerDlnaButton() {
    if (dlnaButtonRegistered) {
        return
    }

    const ButtonComponent = videojs.getComponent('Button')
    const DlnaCastButton = videojs.extend(ButtonComponent, {
        constructor: function constructor(this: any, player: any, options: any) {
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

            try {
                const requestHeaders = source.bearer
                    ? { Authorization: `Bearer ${source.bearer}` }
                    : undefined
                const devicesResponse = await fetch(
                    `${apiDomain}/api/dlna/devices`,
                    {
                        headers: requestHeaders,
                    }
                )
                if (!devicesResponse.ok) {
                    throw new Error(await devicesResponse.text())
                }

                const devices = await devicesResponse.json()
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

                const castResponse = await fetch(`${apiDomain}/api/dlna/cast`, {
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
                    throw new Error(await castResponse.text())
                }
            } catch (err) {
                window.alert(
                    `Falha ao enviar para DLNA: ${
                        err instanceof Error ? err.message : err
                    }`
                )
            }
        },
    })

    videojs.registerComponent('dlnaCastButton', DlnaCastButton)
    dlnaButtonRegistered = true
}
