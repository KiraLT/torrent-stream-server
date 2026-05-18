import React, { useCallback, useMemo } from 'react'
import { useHistory, useLocation } from 'react-router-dom'
import { Container } from 'react-bootstrap'
import { useAsync } from 'react-async-hook'
import { sortBy } from 'common-stuff'

import { TorrentFileModel, TorrentsApi } from 'common/api'
import { getApiConfig } from 'config'
import { addHistoryItem } from 'features/history'
import { TorrentsListWidget, TorrentViewWidget } from 'features/torrents'
import { withBearer } from 'common/hoc'
import { ResultContainer } from 'common/layout'
import { MediaQueueItem } from 'features/player'

export default withBearer(({ bearer }) => {
    const location = useLocation()
    const [link, file] = useMemo(() => {
        const parsed = new URLSearchParams(location.search)
        return [
            parsed.get('torrent') || undefined,
            parsed.get('file') || undefined,
        ]
    }, [location.search])

    if (link) {
        return <PlayPage link={link} file={file} bearer={bearer} />
    }
    return <></>
})

function PlayPage({
    link,
    file,
    bearer,
}: {
    link: string
    file?: string
    bearer?: string
}) {
    const history = useHistory()
    const torrent = useAsync(async () => {
        return new TorrentsApi(getApiConfig({ bearer }))
            .createTorrent({
                torrent: link,
            })
            .then((v) => {
                addHistoryItem({
                    name: v.name,
                    link: v.link,
                })
                return v
            })
    }, [link, bearer])

    const playableFiles = useMemo(
        () =>
            sortBy(
                (torrent.result?.files || []).filter(
                    (v) => v.type.includes('video') || v.type.includes('audio')
                ),
                (v) => v.path.split('/')
            ),
        [torrent.result]
    )

    const torrentFile = useMemo(
        () =>
            file
                ? torrent.result?.files.find((v) => v.path === file)
                : playableFiles[0],
        [torrent.result, file, playableFiles]
    )

    const mediaPlaylist = useMemo<MediaQueueItem[]>(
        () =>
            playableFiles.map((v) => ({
                name: v.name,
                path: v.path,
                type: v.type,
                url: v.stream,
            })),
        [playableFiles]
    )

    const subtitleTracks = useMemo(
        () =>
            torrentFile
                ? getSubtitleTracks(torrent.result?.files || [], torrentFile)
                : [],
        [torrent.result, torrentFile]
    )

    const onFileChange = useCallback(
        (nextFile: MediaQueueItem) => {
            history.push({
                search: `?torrent=${encodeURIComponent(
                    link
                )}&file=${encodeURIComponent(nextFile.path)}`,
            })
            window.scrollTo(0, 0)
        },
        [history, link]
    )

    return (
        <Container fluid className="stream-page">
            <ResultContainer result={torrent}>
                {(result) => (
                    <div className="stream-page-inner">
                        {torrentFile && (
                            <TorrentViewWidget
                                file={torrentFile}
                                torrent={result}
                                playlist={mediaPlaylist}
                                subtitleTracks={subtitleTracks}
                                bearer={bearer}
                                onFileChange={onFileChange}
                            />
                        )}
                        <div className="stream-library-section">
                            <TorrentsListWidget torrent={result} />
                        </div>
                    </div>
                )}
            </ResultContainer>
        </Container>
    )
}

function getSubtitleTracks(
    files: TorrentFileModel[],
    mediaFile: TorrentFileModel
) {
    const mediaBase = stripExtension(mediaFile.path).toLowerCase()

    return files
        .filter((v) => /\.vtt$/i.test(v.path))
        .filter((v) =>
            stripExtension(v.path).toLowerCase().startsWith(mediaBase)
        )
        .map((v) => ({
            id: v.path,
            name: v.name,
            language: detectLanguage(v.name),
            url: v.stream,
        }))
}

function stripExtension(path: string): string {
    return path.replace(/\.[^/.]+$/, '')
}

function detectLanguage(name: string): string {
    const match = name.match(
        /(?:^|[._ -])([a-z]{2}(?:-[a-z]{2})?)(?:[._ -]|$)/i
    )

    return match ? match[1].toLowerCase() : 'pt'
}
