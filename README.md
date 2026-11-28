# LanDrop 局域网快传

在 Mac 上运行，手机（iPhone / Android）连接同一个 Wi-Fi 后扫码打开网页，就能把**相册里的照片、视频**或**“文件” App / iCloud 里的任意文件**直接传到 Mac 本地文件夹。

- 不需要在手机上装 App，用 Safari 即可
- 文件只在局域网内传输，不经过任何云服务器
- 无第三方依赖，只要装了 Node.js 就能运行
- 支持多选、批量上传、实时进度与速度、失败重试
- 保留照片原始的修改时间，同名文件自动重命名为 `xxx (1).jpg`
- Mac 端控制台实时显示收到的文件，一键在 Finder 中查看
- 带访问密钥：只有扫过 Mac 上二维码的设备才能上传

## 运行

需要 Node.js 18.17 或更高版本（`brew install node`，或从 <https://nodejs.org> 下载）。

```bash
npm start
```

也可以在 Finder 里双击 `start.command` 启动（首次可能需要右键 → 打开）。

启动后：

1. 终端里会打印手机访问地址和二维码，同时浏览器会自动打开 Mac 控制台 `http://localhost:8848/`
2. 手机连接和 Mac 相同的 Wi-Fi，用相机扫描二维码
3. 点 **照片和视频** 从相册选择，或点 **文件** 从“文件” App / iCloud 选择
4. 文件会保存到 `~/Downloads/LanDrop`（控制台里可以一键在 Finder 中打开）

### 选项

```bash
npm start -- --dir ~/Pictures/来自手机   # 更换保存目录
npm start -- --port 9000                # 更换端口（默认 8848，被占用会自动顺延）
npm start -- --no-key                   # 关闭访问密钥（同一网络内任何人都能上传）
npm start -- --no-open                  # 启动后不自动打开浏览器
```

也可以用环境变量 `LANDROP_DIR`、`PORT`。

## 常见问题

**手机打不开页面？**
- 确认手机和 Mac 连的是同一个 Wi-Fi（不是访客网络，部分公司/酒店网络会隔离设备）
- 第一次运行时 macOS 可能弹出“是否允许 node 接受传入网络连接”，请点 **允许**。如果之前点了拒绝，到 系统设置 → 网络 → 防火墙 → 选项 里把 node 改为允许
- Mac 有多个网卡时，控制台里可以切换使用哪个地址

**手机提示“请扫描 Mac 上的二维码”？**
需要用带 `?k=` 密钥的完整地址打开一次，之后这台手机就会被记住。密钥保存在 `~/.config/landrop/key`，删掉它会生成新密钥，所有手机需要重新扫码。

**照片被压缩了 / 变成了 JPG？**
iOS 从相册选图时可能会转换格式或压缩。如果选择器顶部有尺寸选项，选“实际大小”。想要完整原片（HEIC、原始视频），可以先在“照片”里 共享 → 存储到“文件”，再通过 **文件** 按钮发送。

**大文件传一半失败？**
传输时请保持手机屏幕常亮、页面在前台。iOS 切到后台会中断上传，回来后点“重试失败项”即可。

## 项目结构

```
src/server.js         HTTP 服务：上传、鉴权、Mac 控制台接口、实时推送
src/qr.js             二维码（SVG 和终端输出）
src/vendor/qrcode/    Kazuhiko Arase 的 QR 编码器（MIT）
public/upload.html    手机端发送页面
public/host.html      Mac 端控制台
start.command         Finder 双击启动脚本
```
