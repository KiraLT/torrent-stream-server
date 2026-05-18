import { Router } from 'express'
import { HttpError, HttpStatusCodes } from 'common-stuff'
import { middleware } from 'express-openapi-validator'
import swaggerUi from 'swagger-ui-express'

import { Globals } from '../config'
import { getAuthRouter } from '../api/auth'
import { getLogsRouter } from '../api/logs'
import { getBrowseRouter } from '../api/browse'
import { getStreamRouter } from '../api/stream'
import { getHlsRouter } from '../api/hls'
import { getTorrentsRouter } from '../api/torrents'
import { getUsageRouter } from '../api/usage'
import { handleApiErrors } from '../helpers/errors'
import { createRouter, openapi } from '../services/openapi'

export function getApiRouter(globals: Globals): Router {
    const { config, logger, dlnaService, logStorage } = globals
    const app = Router()

    const apiKey = config.security.apiKey || config.security.streamApi.key

    if (config.environment === 'development') {
        app.use('/api-docs', swaggerUi.serve, swaggerUi.setup(openapi))
    }

    app.get('/status', (_req, res) => res.send({ status: 'ok' }))
    app.use(getHlsRouter(globals))

    // DLNA Device Description endpoint
    app.get('/device-description.xml', (_req, res) => {
        if (!dlnaService) {
            return res.status(404).send('DLNA not available')
        }
        res.type('application/xml')
        res.send(dlnaService.getDeviceDescriptionXml(config.host, config.port))
    })

    const getDlnaDevices = async (req: any, res: any) => {
        requireApiKey(req)
        if (!dlnaService) {
            return res.status(404).send('DLNA not available')
        }

        const devices: Array<{ id: string; name: string; location: string }> =
            await dlnaService.discoverRenderers()
        res.send(
            devices.map(({ id, name, location }) => ({
                id,
                name,
                location,
            }))
        )
    }

    const castToDlnaDevice = async (req: any, res: any) => {
        requireApiKey(req)
        if (!dlnaService) {
            return res.status(404).send('DLNA not available')
        }

        await dlnaService.cast(req.body)
        res.send({ success: true })
    }

    const streamLogs = (req: any, res: any) => {
        requireApiKey(req)

        res.setHeader('Content-Type', 'text/event-stream')
        res.setHeader('Cache-Control', 'no-cache, no-transform')
        res.setHeader('Connection', 'keep-alive')
        res.flushHeaders?.()

        res.write('retry: 2000\n\n')
        logStorage
            .get()
            .slice()
            .reverse()
            .forEach((log) => {
                res.write(`event: log\ndata: ${JSON.stringify(log)}\n\n`)
            })

        const unsubscribe = logStorage.subscribe((log) => {
            res.write(`event: log\ndata: ${JSON.stringify(log)}\n\n`)
        })
        const heartbeat = setInterval(() => {
            res.write('event: ping\ndata: {}\n\n')
        }, 25 * 1000)

        req.on('close', () => {
            clearInterval(heartbeat)
            unsubscribe()
        })
    }

    const receiveClientLog = (req: any, res: any) => {
        requireApiKey(req)

        const {
            level = 'info',
            scope = 'client',
            message = '',
            details,
        } = req.body || {}
        const normalizedLevel = ['debug', 'info', 'warn', 'error'].includes(
            level
        )
            ? level
            : 'info'
        const detailsText = details ? ` ${JSON.stringify(details)}` : ''

        const logMessage = `[${scope}] ${message}${detailsText}`
        if (normalizedLevel === 'debug') {
            logger.debug(logMessage)
        } else if (normalizedLevel === 'warn') {
            logger.warn(logMessage)
        } else if (normalizedLevel === 'error') {
            logger.error(logMessage)
        } else {
            logger.info(logMessage)
        }
        res.send({ success: true })
    }

    app.get(['/api/dlna/devices', '/dlna/devices'], getDlnaDevices)
    app.post(['/api/dlna/cast', '/dlna/cast'], castToDlnaDevice)
    app.get(['/api/logs/stream', '/logs/stream'], streamLogs)
    app.post(['/api/logs/client', '/logs/client'], receiveClientLog)

    if (config.security.apiEnabled) {
        app.use(
            middleware({
                apiSpec: openapi,
                validateRequests: true,
                validateResponses: config.environment === 'development',
                ignorePaths: (path: string) => {
                    return (
                        path.startsWith('/api/dlna') ||
                        !['/api', '/stream', '/playlist'].some((v) =>
                            path.startsWith(v)
                        )
                    )
                },
                validateSecurity: apiKey
                    ? {
                          handlers: {
                              apiKey: (req) => {
                                  const [type = '', token] = (
                                      req.headers.authorization || ''
                                  ).split(' ')

                                  return (
                                      type.toLowerCase() === 'bearer' &&
                                      token === apiKey
                                  )
                              },
                          },
                      }
                    : false,
            })
        )

        app.use(
            createRouter([
                ...getAuthRouter(globals),
                ...getBrowseRouter(globals),
                ...getUsageRouter(globals),
                ...getLogsRouter(globals),
                ...getTorrentsRouter(globals),
                ...getStreamRouter(globals),
            ])
        )

        app.use('/api/?*', () => {
            throw new HttpError(HttpStatusCodes.NOT_FOUND)
        })
    } else {
        logger.info('API is disabled according to the config')
    }

    app.use(handleApiErrors(logger))

    return app

    function requireApiKey(req: any): void {
        if (!apiKey) {
            return
        }

        const [type = '', token] = (req.headers.authorization || '').split(' ')
        const queryToken =
            req.query.bearer || req.query.token || req.query.access_token
        if (type.toLowerCase() === 'bearer' && token === apiKey) {
            return
        }
        if (queryToken === apiKey) {
            return
        }

        throw new HttpError(HttpStatusCodes.FORBIDDEN)
    }
}
