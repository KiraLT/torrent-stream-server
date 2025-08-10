const fs = require('fs');
const cp = require('child_process');
const path = require('path');

const frontendPath = path.join(__dirname, 'frontend');
const frontendSrcPath = path.join(frontendPath, 'src');

if (fs.existsSync(frontendSrcPath)) {
  console.log('Frontend source code found. Installing frontend dependencies...');
  cp.execSync('npm install', { cwd: frontendPath, stdio: 'inherit' });
} else {
  console.log('Frontend source code not found. Skipping frontend dependency installation.');
}
