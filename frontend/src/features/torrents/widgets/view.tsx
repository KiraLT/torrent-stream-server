import React, { useState } from 'react'
import { Button, Dropdown, DropdownButton, ListGroup } from 'react-bootstrap'
import { formatBytes } from 'common-stuff'

import { TorrentFileModel, TorrentModel } from 'common/api'
import {
    FilePlayerWidget,
    MediaQueueItem,
    SubtitleTrack,
} from 'features/player'
import { GoogleDrivePopupWidget } from 'features/storage'
import { formatFileName } from '../utils'

export function TorrentViewWidget({
    file,
    torrent,
    playlist,
    subtitleTracks,
    bearer,
    onFileChange,
}: {
    file: TorrentFileModel
    torrent: TorrentModel
    playlist?: MediaQueueItem[]
    subtitleTracks?: SubtitleTrack[]
    bearer?: string
    onFileChange?: (file: MediaQueueItem) => void
}): JSX.Element {
    const [gdriveOpen, setGdriveOpen] = useState(false)
    const playableItems = playlist || []

    return (
        <div className="stream-watch-layout">
            <GoogleDrivePopupWidget
                url={file.stream}
                name={file.name}
                open={gdriveOpen}
                onClose={() => setGdriveOpen(false)}
            />
            <FilePlayerWidget
                url={file.stream}
                name={file.name}
                type={file.type}
                path={file.path}
                playlist={playlist}
                subtitleTracks={subtitleTracks}
                bearer={bearer}
                onFileChange={onFileChange}
            />
            <div className="stream-info-strip">
                <div className="stream-title-block">
                    <span className="stream-kicker">{torrent.name}</span>
                    <h1>{formatFileName(file.path, torrent.name)}</h1>
                    <div className="stream-meta-row">
                        <span>{file.type || 'arquivo'}</span>
                        <span>{formatBytes(file.length)}</span>
                        <span>{playableItems.length || 1} itens</span>
                    </div>
                </div>
                <div className="stream-action-row">
                    <Button
                        as={'a'}
                        href={file.stream}
                        target="_blank"
                        rel="noreferrer"
                        variant="info"
                    >
                        <i className="ti-control-play" /> Direto
                    </Button>
                    <DropdownButton title="Salvar" variant="success">
                        <Dropdown.Item
                            eventKey="1"
                            as={'a'}
                            href={file.stream}
                            target="_blank"
                            rel="noreferrer"
                        >
                            <i className="ti-cloud-down"></i> Download
                        </Dropdown.Item>
                        <Dropdown.Item
                            eventKey="1"
                            as={'a'}
                            href={file.streamZip}
                            target="_blank"
                            rel="noreferrer"
                        >
                            <i className="ti-zip"></i> Download zip
                        </Dropdown.Item>
                        <Dropdown.Item
                            eventKey="2"
                            className="g-savetodrive"
                            id="save-to-google-cloud"
                            onSelect={() => setGdriveOpen(true)}
                        >
                            <i className="ti-google"></i> Google Drive
                        </Dropdown.Item>
                    </DropdownButton>
                </div>
            </div>
            {playableItems.length > 1 && (
                <div className="stream-episode-shelf">
                    <div className="stream-section-heading">
                        <span>Arquivos</span>
                        <strong>{playableItems.length}</strong>
                    </div>
                    <ListGroup horizontal className="stream-episode-list">
                        {playableItems.map((item, index) => {
                            const active = item.path === file.path

                            return (
                                <ListGroup.Item
                                    key={item.path}
                                    active={active}
                                    onClick={() => onFileChange?.(item)}
                                    className="stream-episode-card"
                                >
                                    <span className="stream-episode-number">
                                        {String(index + 1).padStart(2, '0')}
                                    </span>
                                    <strong>{item.name}</strong>
                                    <small>{item.type || 'media'}</small>
                                </ListGroup.Item>
                            )
                        })}
                    </ListGroup>
                </div>
            )}
        </div>
    )
}
