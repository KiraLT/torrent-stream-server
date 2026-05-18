import { Models } from '../openapi'

export class LogsStorage {
    logs: Models['Log'][] = []
    limit: number
    listeners = new Set<(log: Models['Log']) => void>()

    constructor(options: { limit: number }) {
        this.limit = options.limit
    }

    add(log: Models['Log']): void {
        this.logs = [log, ...this.logs].slice(0, this.limit)
        this.listeners.forEach((listener) => listener(log))
    }

    get(): Models['Log'][] {
        return this.logs
    }

    subscribe(listener: (log: Models['Log']) => void): () => void {
        this.listeners.add(listener)

        return () => {
            this.listeners.delete(listener)
        }
    }
}
