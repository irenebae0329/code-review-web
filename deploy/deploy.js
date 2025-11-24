// scripts/deploy.js
import { NodeSSH } from 'node-ssh';
import archiver from 'archiver';
import fs from 'fs';
import dotenv from 'dotenv';
import path from 'path';
import { execSync } from 'child_process';
import fse from 'fs-extra'; // 需要安装依赖: pnpm add fs-extra

dotenv.config({
  path: '.env.production'
});

const ssh = new NodeSSH();

console.log(process.env.HOST, process.env.USERNAME);

// === 部署配置 ===
const config = {
  host: process.env.HOST,
  username: process.env.USERNAME,
  password: process.env.PASSWORD,        // 使用密码登录
  remoteDir: '/root/ai-review-web',      // 部署目录
  deployTmp: '/root',                    // 临时上传目录
  appName: 'ai-review-web'
};

// === 1️⃣ 本地构建 ===
async function build() {
  console.log('📦 正在构建 Next.js 项目...');
  const { execSync } = await import('child_process');
  execSync('pnpm install && pnpm build', { stdio: 'inherit' });
}

// === 2️⃣ 打包 ===
async function zipBuild() {
  const distDir = path.resolve('dist');
  const zipPath = path.resolve('dist.zip');

  console.log('🧹 清理旧文件...');
  if (fs.existsSync(distDir)) fse.removeSync(distDir);
  if (fs.existsSync(zipPath)) fs.unlinkSync(zipPath);

  console.log('📦 正在创建 dist 目录...');
  fse.mkdirpSync(distDir);

  console.log('📁 复制构建产物到 dist...');
  // 复制目录
  fse.copySync('.next', path.join(distDir, '.next'));
  fse.copySync('public', path.join(distDir, 'public'));
  fse.copySync('prisma', path.join(distDir, 'prisma'));

  // 复制文件
  const files = [
    'package.json',
    'pnpm-lock.yaml',
    'next.config.js',
    '.env.production',
    '.env'
  ];
  for (const file of files) {
    if (fs.existsSync(file)) {
      fse.copyFileSync(file, path.join(distDir, file));
    }
  }

  console.log('📦 安装生产依赖 (pnpm install --production)...');
  execSync('pnpm install --production', {
    cwd: distDir,
    stdio: 'inherit'
  });

  console.log('🗜️ 正在压缩 dist 目录...');
  const output = fs.createWriteStream(zipPath);
  const archive = archiver('zip', { zlib: { level: 9 } });
  archive.pipe(output);
  archive.directory(distDir, false);
  await archive.finalize();

  console.log('✅ 打包完成: dist.zip');
}

// === 3️⃣ 上传并部署 ===
async function deploy() {
  console.log('🚀 正在连接服务器...');

  // 👉 仅使用密码方式登录
  await ssh.connect({
    host: config.host,
    username: config.username,
    password: config.password,
  });

  console.log('📤 上传中...');
  // 使用 sshpass 添加密码支持
  const scpCmd = `scp dist.zip ${config.username}@${config.host}:${config.deployTmp}/dist.zip`;
  execSync(scpCmd, { stdio: 'inherit' });

  console.log('📦 解压并部署...');
  const commands = [
    `mkdir -p ${config.remoteDir}`,
    `cd ${config.deployTmp}`,
    `unzip -o dist.zip -d ${config.remoteDir}`,
    `cd ${config.remoteDir}`,
    `npx prisma@5.21.1 generate`,
    `pm2 reload ${config.appName} || pm2 start npm --name "${config.appName}" -- run start`,
    `pm2 save`,
  ];

  const result = await ssh.execCommand(commands.join(' && '));
  if (result.stderr) {
    console.error('❌ 部署出错:', result.stderr);
  } else {
    console.log('✅ 部署成功！');
  }

  console.log('🧹 清理临时文件...');
  await ssh.execCommand(`rm -rf ${config.deployTmp}/dist.zip`);
  ssh.dispose();
  console.log('✨ 完成！');
  ssh.dispose();
}

// === 主函数 ===
(async () => {
  await build();
  await zipBuild();
  await deploy();
})();
