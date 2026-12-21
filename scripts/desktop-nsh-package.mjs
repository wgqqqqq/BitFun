#!/usr/bin/env node
// Packages the native desktop app for this machine's OS: forwards every
// argument (`--profile release|release-fast`, `--target <triple>`,
// `--skip-build`, `--updater-archive`) to `package-desktop-nsh-<os>.mjs`.
// `pnpm run desktop:build` and `desktop:build:release-fast` use it.
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const scripts = {
  darwin: 'package-desktop-nsh-macos.mjs',
  win32: 'package-desktop-nsh-windows.mjs',
  linux: 'package-desktop-nsh-linux.mjs',
};

const args = process.argv.slice(2).filter((arg) => arg !== '--');
const ohos = 'aarch64-unknown-linux-ohos';
if (args.includes('--target=' + ohos) || (args.includes('--target') && args[args.indexOf('--target') + 1] === ohos)) {
  await packageHarmonyDesktop();
  process.exit(0);
}

const script = scripts[process.platform];
if (!script) {
  console.error(`[desktop-package] The native desktop app has no package for ${process.platform}`);
  process.exit(1);
}
const result = spawnSync(process.execPath, [path.join(path.dirname(fileURLToPath(import.meta.url)), script), ...args], {
  stdio: 'inherit',
  windowsHide: true,
});
process.exit(result.status ?? 1);

// The OHOS runner is a Stage library. Keep the generator, runtime, Cargo
// output and generated DevEco project in the caller's private build directory.
async function packageHarmonyDesktop() {
  const { parseArgs } = await import('node:util');
  const { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } = await import('node:fs');
  const { root, run, buildNativeUi, copyUiBundle, backendResources, copyResources, requireFiles, dshProfileResource } =
    await import('./desktop-nsh-package-common.mjs');
  const { applyPatch } = await import('./nsh-motion-runtime.mjs');
  const { readNshVersion } = await import('./build-desktop-web-ui.mjs');
  const { NSH_VERSION } = await import('./ci/install-nsh.mjs');
  const { writeUiBundleManifest } = await import('./write-ui-bundle-manifest.mjs');
  const { join, resolve } = path;
  const str = { type: 'string' };
  const { values } = parseArgs({ args, options: {
    target: str, profile: { type: 'string', default: 'release-fast' },
    'work-dir': str, nsh: str, 'dsh-profile': str, 'harmonyos-source': str, 'harmonyos-generator': str,
    'skip-build': { type: 'boolean' },
    'installer-app': { type: 'boolean' }, 'developer-id-dir': str,
  } });
  if (values.profile !== 'release-fast' || !values['work-dir'] || !values.nsh) {
    throw new Error('HarmonyOS desktop requires --work-dir <build directory> --nsh <binary> --profile release-fast');
  }
  const work = resolve(values['work-dir']);
  const nsh = resolve(values.nsh);
  const installer = values['installer-app'];
  const stage = join(work, installer ? 'stage-installer' : 'stage');
  if (installer && (process.platform !== 'darwin' || !values['developer-id-dir'])) {
    throw new Error('--installer-app requires macOS Keychain and --developer-id-dir <signing directory>');
  }
  const app = join(root, 'src/apps/desktop-nsh');
  const profile = values.profile;
  const sdk = process.env.OHOS_SDK_NATIVE;
  const ohosClang = sdk && join(sdk, 'llvm/bin/aarch64-unknown-linux-ohos-clang');
  const env = { ...process.env, NSH: nsh, NSH_HOME: join(work, 'home'), CARGO_TARGET_DIR: join(work, 'runner'),
    ...(ohosClang ? {
      CC_aarch64_unknown_linux_ohos: ohosClang,
      CXX_aarch64_unknown_linux_ohos: ohosClang + '++',
      CARGO_TARGET_AARCH64_UNKNOWN_LINUX_OHOS_LINKER: ohosClang,
    } : {}) };
  if (!sdk || 'v' + readNshVersion(env, nsh) !== NSH_VERSION) {
    throw new Error('Use the installed HarmonyOS SDK and NSH ' + NSH_VERSION);
  }
  mkdirSync(work, { recursive: true });
  const ui = join(work, 'ui');
  const web = join(work, 'web', 'OpenBitFun');
  const patchDir = join(root, 'patches', 'nsh-' + NSH_VERSION.slice(1));
  const main = join(stage, 'entry/src/main');
  const libs = join(stage, 'entry/libs/arm64-v8a');
  const runner = join(app, '.nsh/harmonyos/runner');
  let backend = join(work, 'cargo', ohos, profile, 'libopenbitfun_desktop_lib.so');
  let shell = join(work, 'runner', ohos, profile, 'libnsh_platform_harmonyos.so');
  const extension = join(work, 'extension-host.js');
  if (!values['skip-build']) {
    if (!values['harmonyos-generator'] || !values['harmonyos-source']) {
      throw new Error('Supply the NSH HarmonyOS generator and extracted source via --harmonyos-generator and --harmonyos-source');
    }
    const generator = resolve(values['harmonyos-generator']);
    const source = resolve(values['harmonyos-source']);
    const webSource = resolve(path.dirname(nsh), '../runtime/web');
    requireFiles([generator, join(source, 'Cargo.toml'), join(webSource, 'nsh-browser.wasm')]);
    const sourceVersion = readFileSync(join(source, 'Cargo.toml'), 'utf8').match(/^version = "([^"]+)"$/m)?.[1];
    if (`v${sourceVersion}` !== NSH_VERSION) {
      throw new Error(`The HarmonyOS generator/source must match NSH ${NSH_VERSION}, got ${sourceVersion ?? 'unknown'}`);
    }
    const scratch = mkdtempSync(join(work, 'platform-'));
    try {
      const adapter = join(scratch, 'adapter');
      cpSync(source, adapter, { recursive: true, filter: file => !['.git', 'target'].includes(path.basename(file)) });
      // NSH 0.10 already contains the desktop integration that the legacy
      // 0.8/0.9 patch supplied. Keep the patch for older pinned runtimes,
      // while avoiding stale hunks against the 0.10 source layout.
      if (NSH_VERSION !== 'v0.10.0') {
        applyPatch(adapter, join(patchDir, 'harmonyos-desktop.patch'));
      }
      cpSync(webSource, join(scratch, 'web'), { recursive: true });
      applyPatch(join(scratch, 'web'), join(patchDir, 'web.patch'));
      run('cargo', ['build', '--locked', '-p', 'openbitfun-desktop', '--lib', '--target', ohos,
        '--profile', profile, '--target-dir', join(work, 'cargo'),
        '--config', 'profile.release-fast.inherits="release"',
        '--config', 'profile.release-fast.opt-level="s"',
        '--config', 'profile.release-fast.lto=false',
        '--config', 'profile.release-fast.codegen-units=16',
        '--config', 'profile.release-fast.strip=false',
        '--config', 'profile.release-fast.incremental=true'], { env });
      // Generate the Stage shell without signing or producing a debug HAP.
      // Replace its development library with the optimized runner below.
      run(generator, ['package', app, '--arch', 'arm64', '--debug', '--no-hap', '-o', stage],
        { env: { ...env, NSH_HARMONYOS_SOURCE: adapter } });
      // The generator embeds its own ArkTS templates at compile time.
      const editors = 'src/main/ets/features/NativeEditors.ets';
      cpSync(join(adapter, 'arkts', editors), join(stage, 'nsh', editors));
      run('cargo', ['build', '--locked', '--target', ohos, '--profile', profile,
        '--config', 'profile.release-fast.inherits="release"', '--config', 'profile.release-fast.opt-level="s"',
        '--config', 'profile.release-fast.lto=false', '--config', 'profile.release-fast.codegen-units=16',
        '--config', 'profile.release-fast.strip=false', '--config', 'profile.release-fast.incremental=true'],
      { cwd: runner, env: { ...env, OHOS_NDK_HOME: path.dirname(sdk), LIBCLANG_PATH: join(sdk, 'llvm/lib'),
        BINDGEN_EXTRA_CLANG_ARGS_aarch64_unknown_linux_ohos: '--target=aarch64-linux-ohos --sysroot=' + join(sdk, 'sysroot') + ' -D__MUSL__' } });
      run(nsh, ['package', 'src/nsh-ui/WebApp.tsx', '--target', 'web', '-o', join(work, 'web')],
        { env: { ...env, NSH_RUNTIME: scratch } });
      run('bun', ['build', './src/main.ts', '--target=bun', '--outfile=' + extension],
        { cwd: join(root, 'src/apps/extension-host') });
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
    // The repository Cargo config may override --target-dir. Resolve the
    // actual outputs so packaging remains independent of that local policy.
    if (!existsSync(backend)) {
      const candidate = join(root, 'target', ohos, profile, 'libopenbitfun_desktop_lib.so');
      if (existsSync(candidate)) backend = candidate;
    }
    if (!existsSync(shell)) {
      const candidate = join(runner, 'target', ohos, profile, 'libnsh_platform_harmonyos.so');
      if (existsSync(candidate)) shell = candidate;
    }
  }
  if (installer) {
    if (values['skip-build']) {
      // Reuse the generated shell without inheriting debug signing or cached HAPs.
      cpSync(join(work, 'stage'), stage, { recursive: true,
        filter: file => !['.hvigor', 'oh_modules', 'build', '.sign', 'local.properties'].includes(path.basename(file)) });
    }
    const projectFile = join(stage, 'build-profile.json5');
    const project = JSON.parse(readFileSync(projectFile, 'utf8'));
    project.app.signingConfigs = [];
    for (const product of project.app.products) delete product.signingConfig;
    writeFileSync(projectFile, JSON.stringify(project, null, 2));
    const appFile = join(stage, 'AppScope/app.json5');
    const config = JSON.parse(readFileSync(appFile, 'utf8'));
    config.app.bundleName = 'com.openbitfun.desktop';
    const [major, minor, patch] = config.app.versionName.split('.').map(Number);
    const versionCode = major * 1000000 + minor * 1000 + patch;
    if (!Number.isSafeInteger(versionCode)) throw new Error('Expected a numeric HarmonyOS release version');
    config.app.versionCode = Math.max(config.app.versionCode, versionCode);
    writeFileSync(appFile, JSON.stringify(config, null, 2));
  }
  requireFiles([backend, shell, extension, join(web, 'index.html'), join(main, 'module.json5')]);
  buildNativeUi({ nshOut: ui, target: ohos, env, binary: nsh });
  const raw = join(main, 'resources/rawfile');
  const resources = join(main, 'resources/resfile');
  rmSync(raw, { recursive: true, force: true });
  copyUiBundle(ui, raw);
  writeUiBundleManifest(web, { nsh: NSH_VERSION.slice(1) });
  const dshProfile = dshProfileResource(values['dsh-profile'] && resolve(values['dsh-profile']));
  const pairs = backendResources({ webSite: web, dshProfile }).map(([file, name]) =>
    [name === 'resources/ext-host/extension-host.js' ? extension : file, name]);
  requireFiles(pairs.map(([file]) => file));
  rmSync(resources, { recursive: true, force: true });
  copyResources(pairs, resources);
  for (const library of [backend, shell]) {
    run(join(sdk, 'llvm/bin/llvm-strip'), ['--strip-unneeded', '-o', join(libs, path.basename(library)), library]);
  }
  const media = join(stage, 'AppScope/resources/base/media');
  rmSync(join(media, 'app_icon.svg'), { force: true });
  cpSync(join(root, 'src/apps/desktop/icons/openbitfun-app-icon.png'), join(media, 'app_icon.png'));
  cpSync(join(app, 'harmonyos'), join(main, 'ets/entryability'), {
    recursive: true, filter: file => file === join(app, 'harmonyos') || file.endsWith('.ets'),
  });
  // Reuse NSH's system paste button when cross-app reads need user consent.
  const index = join(stage, 'nsh/index.ets');
  const exports = readFileSync(index, 'utf8');
  const clipboard = "export { NativeClipboard } from './src/main/ets/features/NativeClipboard';";
  if (!exports.includes(clipboard)) writeFileSync(index, exports + '\n' + clipboard + '\n');
  // The default resource filter strips the DSH profile's hidden build stamp.
  // The caller supplies a generated project containing only the staged assets.
  const buildPath = join(stage, 'entry/build-profile.json5');
  const build = JSON.parse(readFileSync(buildPath, 'utf8'));
  build.buildOption.resOptions = { ...build.buildOption.resOptions, ignoreResourcePattern: ['**/.DS_Store'] };
  writeFileSync(buildPath, JSON.stringify(build, null, 2));
  const modulePath = join(main, 'module.json5');
  const config = JSON.parse(readFileSync(modulePath, 'utf8'));
  const mod = config.module;
  mod.deviceTypes = ['2in1'];
  mod.abilities.find(ability => ability.name === mod.mainElement).srcEntry = './ets/entryability/DesktopAbility.ets';
  const permission = 'ohos.permission.CUSTOM_SCREEN_CAPTURE';
  const persist = 'ohos.permission.FILE_ACCESS_PERSIST';
  const downloads = 'ohos.permission.READ_WRITE_DOWNLOAD_DIRECTORY';
  const system = [persist, 'ohos.permission.WINDOW_TOPMOST', 'ohos.permission.SET_WINDOW_TRANSPARENT'];
  mod.requestPermissions = mod.requestPermissions.filter(item => ![permission, ...system, downloads].includes(item.name));
  mod.requestPermissions.push(...system.map(name => ({ name })));
  mod.requestPermissions.push({ name: downloads, reason: '$string:desktop_download',
    usedScene: { abilities: [mod.mainElement], when: 'inuse' } });
  mod.requestPermissions.push({ name: permission, reason: '$string:desktop_capture',
    usedScene: { abilities: [mod.mainElement], when: 'inuse' } });
  writeFileSync(modulePath, JSON.stringify(config, null, 2));
  for (const [locale, value] of [['base', 'Capture the desktop when you share your screen.'],
    ['zh_CN', '在你主动共享桌面时获取屏幕画面。']]) {
    const element = join(main, 'resources', locale, 'element');
    mkdirSync(element, { recursive: true });
    const temporary = locale === 'zh_CN' ? '该目录仅限本次访问，下次启动请重新选择。' :
      'This folder is available for this session only. Select it again next time.';
    const download = locale === 'zh_CN' ? '将你主动下载的文件保存到下载目录。' :
      'Save the files you download to the Downloads folder.';
    writeFileSync(join(element, 'string.json'), JSON.stringify({ string: [
      { name: 'desktop_capture', value }, { name: 'desktop_folder_temporary', value: temporary },
      { name: 'desktop_download', value: download },
    ] }));
  }
  run('ohpm', ['install'], { cwd: stage });
  run('hvigorw', ['--mode', 'module', '-p', 'module=entry@default', '-p', 'product=default',
    '-p', 'buildMode=release', 'assembleHap', '--no-daemon'], { cwd: stage });
  const hap = join(stage, 'entry/build/default/outputs/default/entry-default-unsigned.hap');
  requireFiles([hap]);
  if (installer) {
    const { execFileSync } = await import('node:child_process');
    const material = resolve(values['developer-id-dir']);
    const cert = join(material, 'OpenBitFun-PC-DeveloperID.cer');
    const provision = join(material, 'OpenBitFun-PC-DeveloperID-Release.p7b');
    const store = join(material, 'OpenBitFun-PC.p12');
    const tools = join(sdk, '../toolchains/lib');
    const signer = join(tools, 'hap-sign-tool.jar');
    const packer = join(tools, 'app_packing_tool.jar');
    requireFiles([cert, provision, store, signer, packer]);
    const read = (cmd, argv) => execFileSync(cmd, argv, { windowsHide: true, encoding: 'utf8' });
    const profile = JSON.parse(read('openssl', ['smime', '-verify', '-noverify', '-inform', 'DER', '-in', provision]));
    const pack = JSON.parse(readFileSync(join(path.dirname(hap), 'pack.info'), 'utf8')).summary;
    if (profile.type !== 'release' || profile['app-distribution-type'] !== 'developer_id' ||
        profile['bundle-info']['bundle-name'] !== pack.app.bundleName || pack.app.bundleName !== 'com.openbitfun.desktop') {
      throw new Error('Expected a matching Developer ID release profile for OpenBitFun PC');
    }
    const scratch = mkdtempSync(join(work, 'installer-'));
    try {
      const contents = join(scratch, 'Contents');
      const signed = join(contents, 'OpenBitFun/entry.hap');
      mkdirSync(path.dirname(signed), { recursive: true });
      const alias = 'openbitfun-desktop';
      const password = read('security', ['find-generic-password', '-s', 'OpenBitFun HarmonyOS PC Developer ID',
        '-a', alias, '-w']).replace(/\r?\n$/, '');
      if (!password || /[\r\n]/.test(password)) throw new Error('Invalid Developer ID Keychain entry');
      // JDK argument files on stdin keep signing passwords out of process arguments and logs.
      function signAndVerify(input, output, options) {
        const signArgs = ['-jar', signer, 'sign-app', '-mode', 'localSign', '-keyAlias', alias, '-keyPwd', password,
          '-appCertFile', cert, '-profileFile', provision, '-inFile', input, '-signAlg', 'SHA256withECDSA',
          '-keystoreFile', store, '-keystorePwd', password, '-outFile', output, ...options];
        const sign = spawnSync('java', ['@/dev/stdin'], { windowsHide: true,
          input: signArgs.map(arg => JSON.stringify(arg)).join('\n') + '\n' });
        if (sign.status !== 0) throw new Error('Developer ID signing failed for ' + path.basename(input));
        const embedded = join(scratch, path.basename(output) + '.p7b');
        run('java', ['-jar', signer, 'verify-app', '-inFile', output, '-outCertChain', embedded + '.cer',
          '-outProfile', embedded]);
        if (!readFileSync(embedded).equals(readFileSync(provision))) throw new Error('Embedded profile mismatch');
      }
      signAndVerify(hap, signed, ['-compatibleVersion', String(pack.modules[0].apiVersion.compatible)]);
      // Hvigor 6.26.22 rejects installerMode. Use the 26.0.1 SDK installer packer directly.
      const archive = join(scratch, 'installer-unsigned.app');
      run('java', ['-jar', packer, '--mode', 'installer', '--contents', contents, '--out-path', archive]);
      const verified = join(scratch, 'installer-signed.app');
      signAndVerify(archive, verified, ['-inForm', 'zip']);
      const output = join(work, 'OpenBitFun-PC-' + pack.app.version.name + '-arm64-signed.app');
      cpSync(verified, output);
      console.log('HarmonyOS Developer ID installer ' + output);
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
    return;
  }
  console.log('HarmonyOS desktop HAP ' + hap);
}
