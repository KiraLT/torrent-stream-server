import React, { useEffect, useMemo, useState } from 'react'
import {
    Alert,
    Badge,
    Button,
    Card,
    Container,
    ListGroup,
} from 'react-bootstrap'

import { withBearer } from 'common/hoc'
import { Log } from 'common/api'
import { apiDomain } from 'config'

const MAX_VISIBLE_LOGS = 500

export default withBearer(({ bearer }) => {
    const [logs, setLogs] = useState<Log[]>([])
    const [connected, setConnected] = useState(false)
    const [error, setError] = useState('')
    const [level, setLevel] = useState<'all' | Log['level']>('all')

    const streamUrl = useMemo(() => {
        const url = new URL('/api/logs/stream', apiDomain)
        if (bearer) {
            url.searchParams.set('bearer', bearer)
        }
        return url.href
    }, [bearer])

    useEffect(() => {
        setError('')
        const source = new EventSource(streamUrl)

        source.addEventListener('open', () => {
            setConnected(true)
            setError('')
        })
        source.addEventListener('error', () => {
            setConnected(false)
            setError('Conexao em tempo real perdida. Tentando reconectar...')
        })
        source.addEventListener('log', (event) => {
            const log = JSON.parse((event as MessageEvent).data) as Log
            setLogs((current) => [log, ...current].slice(0, MAX_VISIBLE_LOGS))
        })

        return () => {
            source.close()
        }
    }, [streamUrl])

    const visibleLogs = useMemo(
        () => logs.filter((log) => level === 'all' || log.level === level),
        [level, logs]
    )

    return (
        <Container className="mt-3 content">
            <Card className="realtime-logs-card">
                <Card.Header className="d-flex flex-wrap align-items-center justify-content-between">
                    <Card.Title as="h3" className="mb-0">
                        <i className="ti-pulse text-info" /> Logs em tempo real
                    </Card.Title>
                    <div className="realtime-logs-actions">
                        <Badge variant={connected ? 'success' : 'warning'}>
                            {connected ? 'conectado' : 'reconectando'}
                        </Badge>
                        {(
                            ['all', 'debug', 'info', 'warn', 'error'] as const
                        ).map((item) => (
                            <Button
                                key={item}
                                size="sm"
                                variant={
                                    level === item ? 'info' : 'outline-light'
                                }
                                onClick={() => setLevel(item)}
                            >
                                {item.toUpperCase()}
                            </Button>
                        ))}
                        <Button
                            size="sm"
                            variant="outline-light"
                            onClick={() => setLogs([])}
                        >
                            Limpar
                        </Button>
                    </div>
                </Card.Header>
                <Card.Body>
                    {error && <Alert variant="warning">{error}</Alert>}
                    <ListGroup variant="flush" className="realtime-logs-list">
                        {visibleLogs.length === 0 && (
                            <Alert variant="info" className="mb-0">
                                Aguardando eventos do servidor.
                            </Alert>
                        )}
                        {visibleLogs.map((log, index) => (
                            <RealtimeLogEntry
                                log={log}
                                key={`${log.time}-${index}`}
                            />
                        ))}
                    </ListGroup>
                </Card.Body>
            </Card>
        </Container>
    )
})

function RealtimeLogEntry({ log }: { log: Log }): JSX.Element {
    const date = new Date(log.time * 1000)

    return (
        <ListGroup.Item className="realtime-log-entry">
            <span className="realtime-log-time">
                {date.toISOString().replace('T', ' ').split('.')[0]}
            </span>
            <span
                className={`realtime-log-level realtime-log-level-${log.level}`}
            >
                {log.level.toUpperCase()}
            </span>
            <span className="realtime-log-message">
                {log.message.split('\n').map((line, index) => (
                    <span key={index}>{line}</span>
                ))}
            </span>
        </ListGroup.Item>
    )
}
