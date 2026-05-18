const { spawnSync } = require('child_process')

const command = process.argv[2]

if (!command) {
    console.error('Missing react-scripts command')
    process.exit(1)
}

const [majorVersion] = process.versions.node.split('.').map(Number)
const nodeOptions = [process.env.NODE_OPTIONS]

if (majorVersion >= 17) {
    nodeOptions.push('--openssl-legacy-provider')
}

const args = [require.resolve('react-scripts/bin/react-scripts'), command]

const result = spawnSync(process.execPath, args, {
    stdio: 'inherit',
    env: {
        ...process.env,
        NODE_OPTIONS: nodeOptions.filter(Boolean).join(' '),
        SKIP_PREFLIGHT_CHECK: 'true',
    },
})

if (typeof result.status === 'number') {
    process.exit(result.status)
}

process.exit(1)
