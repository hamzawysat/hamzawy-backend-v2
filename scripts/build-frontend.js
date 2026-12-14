'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFileSync } = require('child_process');

const root = path.resolve(__dirname, '..');
const source = path.join(root, 'frontend');
const output = path.join(root, 'frontend-dist');
const toolsDir = path.join(os.tmpdir(), 'sonaa-frontend-build-tools');
const modules = path.join(toolsDir, 'node_modules');

function ensureTools() {
  const packages = [
    'html-minifier-terser@7.2.0',
    'terser@5.43.1',
    'clean-css@5.3.3',
    'tailwindcss@3.4.17',
    'postcss@8.5.6',
    'lucide@0.468.0'
  ];
  const requiredVersions = {
    'html-minifier-terser': '7.2.0',
    terser: '5.43.1',
    'clean-css': '5.3.3',
    tailwindcss: '3.4.17',
    postcss: '8.5.6',
    lucide: '0.468.0'
  };
  const toolsReady = Object.entries(requiredVersions).every(([name, version]) => {
    try {
      return require(path.join(modules, name, 'package.json')).version === version;
    } catch (_) {
      return false;
    }
  });
  if (toolsReady) return;
  fs.mkdirSync(toolsDir, { recursive: true });
  execFileSync('npm', [
    'install', '--prefix', toolsDir, '--no-save', '--no-package-lock',
    '--ignore-scripts', ...packages
  ], { stdio: 'inherit' });
}

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? walk(full) : entry.isFile() ? [full] : [];
  });
}

async function main() {
  if (!fs.existsSync(source)) throw new Error('frontend source directory not found');
  ensureTools();
  const { minify: minifyHtml } = require(path.join(modules, 'html-minifier-terser'));
  const { minify: minifyJs } = require(path.join(modules, 'terser'));
  const CleanCSS = require(path.join(modules, 'clean-css'));
  const tailwindcss = require(path.join(modules, 'tailwindcss'));
  const postcss = require(path.join(modules, 'postcss'));

  fs.rmSync(output, { recursive: true, force: true });
  fs.cpSync(source, output, { recursive: true });

  const tailwindConfig = require(path.join(root, 'tailwind.config.js'));
  const tailwindResult = await postcss([tailwindcss(tailwindConfig)]).process(
    ['@tailwind base;', '@tailwind components;', '@tailwind utilities;'].join('\n'),
    { from: path.join(root, 'tailwind.input.css') }
  );
  const generatedCss = path.join(output, 'css', 'tailwind.generated.css');
  fs.mkdirSync(path.dirname(generatedCss), { recursive: true });
  fs.writeFileSync(generatedCss, tailwindResult.css, 'utf8');

  // Serve bcryptjs from the same pinned npm dependency used by the backend.
  const bcryptBundle = require.resolve('bcryptjs/dist/bcrypt.min.js');
  const localVendorDir = path.join(output, 'js', 'vendor');
  fs.mkdirSync(localVendorDir, { recursive: true });
  fs.copyFileSync(bcryptBundle, path.join(localVendorDir, 'bcrypt.min.js'));
  const lucideBundle = path.join(modules, 'lucide', 'dist', 'umd', 'lucide.min.js');
  fs.copyFileSync(lucideBundle, path.join(localVendorDir, 'lucide.min.js'));
  fs.copyFileSync(path.join(modules, 'lucide', 'LICENSE'), path.join(localVendorDir, 'LUCIDE-LICENSE.txt'));
  fs.copyFileSync(path.join(path.dirname(require.resolve('bcryptjs')), 'LICENSE'), path.join(localVendorDir, 'BCRYPTJS-LICENSE.txt'));
  fs.copyFileSync(path.join(modules, 'tailwindcss', 'LICENSE'), path.join(output, 'css', 'TAILWIND-LICENSE.txt'));

  const sourceFiles = walk(output);
  let before = 0;
  let after = 0;
  let htmlCount = 0;
  let jsCount = 0;
  let cssCount = 0;

  for (const file of sourceFiles) {
    const ext = path.extname(file).toLowerCase();
    if (!['.html', '.js', '.css'].includes(ext)) continue;
    const original = fs.readFileSync(file, 'utf8');
    let minified;
    if (ext === '.html') {
      minified = await minifyHtml(original, {
        collapseWhitespace: true,
        conservativeCollapse: true,
        removeComments: true,
        minifyCSS: true,
        minifyJS: true,
        keepClosingSlash: true,
        caseSensitive: true,
        continueOnParseError: false
      });
      htmlCount++;
    } else if (ext === '.js') {
      let result;
      try {
        result = await minifyJs(original, {
          compress: true,
          mangle: true,
          format: { comments: false },
          ecma: 2020
        });
      } catch (error) {
        error.message = path.relative(source, file) + ': ' + error.message;
        throw error;
      }
      if (result.error) throw result.error;
      minified = result.code;
      jsCount++;
    } else {
      const result = new CleanCSS({ level: 2 }).minify(original);
      if (result.errors && result.errors.length) throw new Error(result.errors.join('\n'));
      minified = result.styles;
      cssCount++;
    }
    fs.writeFileSync(file, minified, 'utf8');
    before += Buffer.byteLength(original);
    after += Buffer.byteLength(minified);
  }

  const percent = before ? ((1 - after / before) * 100).toFixed(1) : '0.0';
  console.log(`Sonaa frontend build complete: ${htmlCount} HTML, ${jsCount} JS, ${cssCount} CSS files; ${before} -> ${after} bytes (${percent}% smaller before HTTP compression).`);
}

main().catch(error => {
  console.error('Sonaa frontend minification failed:', error);
  process.exitCode = 1;
});
