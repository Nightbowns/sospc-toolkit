const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const mode = (process.argv[2] || 'master').toLowerCase();
const rootDir = path.resolve(__dirname, '..');
const editionFile = path.join(rootDir, 'src', 'main', 'edition.json');

function setEdition(edition) {
  fs.writeFileSync(editionFile, JSON.stringify({ edition }, null, 2) + '\n', 'utf8');
}

function runBuilder(args) {
  execSync(`npx electron-builder ${args}`, {
    cwd: rootDir,
    stdio: 'inherit'
  });
}

try {
  if (mode === 'client') {
    console.log('\n=== Building SOSPC Asistencia (Public Client Portable Edition) ===\n');
    setEdition('client');
    runBuilder(
      '--win portable --x64 -c.productName="SOSPC Asistencia" -c.portable.artifactName="SOSPC-Asistencia-Portable-${version}.exe"'
    );
  } else if (mode === 'master') {
    console.log('\n=== Building SOSPC Master (Technician Private Portable Edition) ===\n');
    setEdition('master');
    runBuilder(
      '--win portable --x64 -c.productName="SOSPC Master" -c.portable.artifactName="SOSPC-Master-Portable-${version}.exe"'
    );
  } else if (mode === 'installer') {
    console.log('\n=== Building SOSPC Master Setup (Permanent Windows Installer) ===\n');
    setEdition('master');
    runBuilder(
      '--win nsis --x64 -c.productName="SOSPC Master" -c.nsis.artifactName="SOSPC-Master-Setup-${version}.exe"'
    );
  } else if (mode === 'all') {
    execSync('node scripts/build-edition.js client', { cwd: rootDir, stdio: 'inherit' });
    execSync('node scripts/build-edition.js master', { cwd: rootDir, stdio: 'inherit' });
    execSync('node scripts/build-edition.js installer', { cwd: rootDir, stdio: 'inherit' });
  } else {
    throw new Error(`Unknown build mode: ${mode}. Use client | master | installer | all`);
  }
} finally {
  setEdition('master');
}
