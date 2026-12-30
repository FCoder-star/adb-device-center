# Device Center

在电脑上连接 Android / iOS 模拟器设备、检查双端安装包、调试应用、反混淆崩溃堆栈并导出问题现场。可以运行 macOS 桌面应用，也可以从源码启动本地网页。**查看签名、获取 Facebook Key Hash、检查 APK / AAB / IPA 安装包与 ProGuard / R8 堆栈反混淆均无需连接手机。**

[快速开始](#快速开始) · [签名文件查看](#签名文件查看) · [Google Play 提审检查](#google-play-提审检查) · [iOS IPA 体检](#ios-ipa-体检) · [崩溃与 ANR 反混淆](#崩溃与-anr-反混淆) · [设备与应用调试](#设备与应用调试) · [本地打包](#本地打包) · [常见问题](#常见问题)

![Device Center 首页，右侧展示连接设备与模拟器入口](docs/images/welcome.png)

本文截图来自当前网页界面，设备、应用和提审数值均为演示数据。点击缩略图可查看完整界面。

## 快速开始

下载了源码，想生成 Mac 安装包？直接查看[本地打包命令](#本地打包)。

### 使用 macOS 桌面应用

在 macOS 13 或更高版本上，打开与芯片架构匹配的 DMG，将 **Device Center.app** 拖入「应用程序」后启动。Universal 包同时支持 Apple Silicon 和 Intel。桌面包自带本地服务，运行时无需安装 Dart。是否附带 adb 和 scrcpy 取决于打包选项。

- **检查安装包**：打开「应用调试 → Google Play 提审检查」拖入 APK / AAB，或打开「应用调试 → iOS IPA 体检」直接拖入 `.ipa`。
- **连接 Android**：开启开发者选项和 USB 调试，插入数据线，在手机上确认电脑的调试授权。也可打开「连接设备」进行无线配对。
- **没有真机**：打开「模拟器管理」，启动已配置的 Android AVD 或 iOS Simulator。

### 从源码运行

安装 [Dart SDK](https://dart.dev/get-dart)，在终端执行

```bash
git clone https://github.com/FCoder-star/adb-device-center.git
cd adb-device-center
dart run bin/server.dart
```

访问 [本地工作台](http://127.0.0.1:17321)。服务只监听本机回环地址，按 Ctrl+C 停止。端口冲突时可用 `DEVICE_CENTER_PORT=17322 dart run bin/server.dart`，并访问对应端口。macOS 也可以双击 [start.command](start.command) 在默认端口启动或复用服务。

### 按功能准备工具

| 功能 | 所需工具 |
| --- | --- |
| Android 真机、无线调试、崩溃拉取 | [Android SDK Platform-Tools](https://developer.android.com/tools/releases/platform-tools) 中的 adb |
| Android 模拟器 | Android Emulator、系统镜像和已创建的 AVD |
| 签名文件查看 | 完整 JDK 17 或更高版本，可用 `JAVA_HOME` 指定 JDK 根目录 |
| APK 清单、签名与 Facebook Key Hash | Android SDK Build-Tools 中的 aapt2、apksigner，以及 JDK 中的 keytool |
| AAB 清单、通用 APK 转换 | Java 17+、[bundletool](https://github.com/google/bundletool) 和 unzip。转换安装另需调试密钥 |
| SQLite 数据库只读查看 | `sqlite3` 命令行工具（macOS 默认内置 `/usr/bin/sqlite3`），目标 Android 应用需为 `debuggable` |
| iOS IPA 体检、ProGuard/R8 反混淆 | 无需额外外部工具（内置纯 Dart 解析器，离线可用） |
| Android 投屏 | [scrcpy](https://github.com/Genymobile/scrcpy) 2.0+，也可在投屏页安装 |
| iOS 模拟器与真机识别 | macOS、完整 Xcode、对应的 Simulator 运行时或已配对真机 |

可通过 `DEVICE_CENTER_ADB`、`DEVICE_CENTER_SCRCPY`、`DEVICE_CENTER_SQLITE3` 和 `BUNDLETOOL_JAR` 指定工具位置。缺少某个平台的工具时，其他平台仍可使用。

## 本地打包

### 在当前 Mac 上打包（M 系列 / Intel）

先安装 [Dart SDK](https://dart.dev/get-dart) 和 Xcode 命令行工具。打开终端，进入解压或克隆后的项目根目录（包含 `macos/` 的目录），执行以下命令。成功后会自动在 Finder 打开输出目录。

```bash
bash macos/scripts/build_macos_app.sh --arch host --bundle-tools && open dist/macos
```

`--arch host` 使用当前架构，`--bundle-tools` 会联网下载并内置 adb 和 scrcpy。打包结果在 `dist/macos/` 下。

| 产物 | 文件名 |
| --- | --- |
| 可直接运行的应用 | `Device Center.app` |
| M 系列安装包（原生终端） | `Device-Center-macOS-arm64.dmg` |
| Intel 安装包 | `Device-Center-macOS-x86_64.dmg` |

构建时会用 macOS 的 `iconutil` 生成应用图标并将解码后的 16、32 像素及 Retina 图标与源图逐像素比较。DMG 文件的自定义图标保存在本机文件系统元数据中，经浏览器下载或跨文件系统复制后可能显示为通用磁盘图标，不影响包内应用。

### 只生成应用，跳过 DMG

本地调试时可跳过制作安装镜像，构建成功后直接启动应用。

```bash
bash macos/scripts/build_macos_app.sh --arch host --bundle-tools --skip-dmg && open "dist/macos/Device Center.app"
```

### 打包 Universal 版本

如需同时支持两种芯片，可运行 [macOS 构建工作流](.github/workflows/build-macos-app.yml)，或分别在对应架构上编译服务端后合并

```bash
./macos/scripts/build_macos_app.sh --arch universal \
  --server-arm64 /path/to/server-arm64 \
  --server-x64 /path/to/server-x64 \
  --bundle-tools
```

## 签名文件查看

打开左侧「工作台 → 签名文件查看」，也可以在「Google Play 提审检查」顶部点击「查看签名文件」。 两个入口都会在右侧工作区打开查看器。切换到其他功能时，查看器会取消读取并清除已选文件、密码和证书结果。

| 查看签名证书 | 从已签名 APK 获取 Facebook Key Hash |
| --- | --- |
| [![测试密钥库的别名、证书指纹及复制按钮](docs/images/certificates.png)](docs/images/certificates.png) | [![APK 验签后显示签名者对应的 Facebook Key Hash](docs/images/facebook-key-hash.png)](docs/images/facebook-key-hash.png) |

1. 选择或拖入一个不超过 8 MiB 的文件。支持 JKS、Android Keystore、PKCS#12（P12 / PFX）和 X.509 证书（PEM / CER / CRT / DER）。
2. 打开密钥库时输入**库密码**。独立证书的密码栏留空。点击「读取证书」。
3. 选择构建时使用的别名。若显示证书链，选择该别名的第一张签名证书。可查看主体、颁发者、序列号、公钥及签名算法。日期状态仅反映有效期。

| 要完成的任务 | 应复制的值 |
| --- | --- |
| 配置要求 SHA-1、SHA-256、SHA-512 或 MD5 的服务 | 选中证书对应的指纹。需要连续十六进制字符串时，勾选「去掉冒号并转小写」 |
| 配置 Facebook Android 登录 | **Facebook Key Hash**，保留大小写和末尾的 `=` |
| 核对两个文件是否一致 | 展开「文件哈希」查看整个文件的 SHA-256 |

文件和密码经本机回环服务传给 Java 标准输入。查看器不保存密码或密钥库，也不导出私钥。请只打开可信文件，MD5 和 SHA-1 仅用于兼容旧接口。

### Facebook 登录 Key Hash

**有已签名 APK 时**，在「签名文件查看」点击「APK · Facebook Key Hash」并选择文件。也可以直接把 APK 拖入「应用调试 → Google Play 提审检查」。验签成功后，复制结果顶部的 Key Hash，填入 Facebook 开发者后台 Android 平台的 **Key Hashes**。多签名 APK 会按签名者分别显示。

**只有密钥库或公开证书时**，按上面的步骤读取证书，直接复制「Facebook Key Hash」。该值取自证书 DER 编码的 SHA-1 原始摘要，再用标准 Base64 编码。无需手工转换十六进制指纹。

> **调试版能登录，商店版提示 Invalid key hash？** 先核对安装来源。调试版、本地发布版和 Google Play 分发版可能使用不同证书。启用 Play 应用签名后，请使用 Play 实际分发的 APK，或从 Play Console 下载应用签名证书再读取。仅凭 AAB 的上传证书无法确认线上 Key Hash。

## Google Play 提审检查

![Google Play 提审检查示例，显示目标 API、结算库、DEX 大小和 R8 三项比例](docs/images/review.png)

1. 进入「应用调试 → Google Play 提审检查」，选择或拖入单个发布包，最大 1 GiB。文件由本机服务处理，无需安装应用或上传至 Google。
2. 选择「普通应用」或「游戏」，再选择发布平台。切换选项会重新判断已有结果，无需重新上传。
3. 检查提示，可选择历史快照或导入旧版 `play-review.json` 做版本对比（包体积、DEX、敏感权限、SDK 与 16 KB 变化），并一键复制/导出 Markdown 评审单、独立 HTML 报告或 JSON。将报告与同一版本在 Play Console 的 App Bundle Explorer 中显示的数据核对。

| 检查项 | 读取方式与限制 |
| --- | --- |
| 目标 API | 从 APK 清单或 AAB 的 base 模块清单读取 `targetSdkVersion`，与所选平台的新应用及更新要求比较 |
| Play Billing | 读取清单中的 `com.google.android.play.billingclient.version`。只有结算权限、版本缺失或声明冲突时，应检查发布构建的依赖树 |
| 16 KB 页面 | 逐个检查 SO 的 ELF 加载段和 APK 未压缩条目起始偏移。AAB 需另查生成的 APK，静态对齐仍需配合 16 KB 设备运行验证 |
| 敏感权限 | 列出清单中的定位、媒体、通知、存储等声明和整改建议。AAB 检查 base 模块，实际使用及政策资格需人工复核。 |
| 第三方 SDK | 结合 DEX 类名和包内版本文件识别 Firebase、AdMob、Facebook、Adjust 等组件。混淆或移除元数据可能造成漏检。 |
| 包体积分析 | 按压缩后或原始大小查看分类占比和最大文件，压缩后包含 ZIP 结构及签名块等开销。 |
| 签名证书 | APK 使用新版 apksigner 和 JDK keytool，选择 APK 后可追加匹配的 .idsig 复验 V4。AAB 读取 JAR 证书，无法据此判断 Play 下发 APK 的签名。 |
| Manifest 配置 | 检查调试、备份和明文网络设置，标注默认值、资源引用和需进一步核对的规则。 |
| 未压缩 DEX | 合计 APK 根目录或 AAB 各模块 dex 目录下的 `classes*.dex`，按十进制 MB 显示。接近门槛时以控制台为准 |
| 混淆、优化、缩减 | AAB 包含 `BUNDLE-METADATA/com.android.tools/r8.json` 时，从 100% 分别减去 stats 中的 `noObfuscationPercentage`、`noOptimizationPercentage`、`noShrinkingPercentage` |
| 辅助统计 | 映射表改名率统计 proguard.map 中全限定类名发生变化的条目，包含包名变化。短类名占比统计 DEX 定义中末段仅含 1–2 个英文字母的类，包含第三方库 |

**如何理解百分比？** R8 分数反映构建配置允许处理的代码范围。缺少统计时显示「—」，实际为零时显示 0%。仅凭短类名或映射表无法复现 Google Play 的完整评分，两项辅助数据均不参与门槛判断。

### 政策快照 · 2026 年 12 月

- [目标 API 要求](https://support.google.com/googleplay/android-developer/answer/11926878?hl=en)规定，新应用和更新在手机、平板上至少需 API 36，Wear OS 和 Android Automotive OS 需 API 35，Android TV 和 XR 需 API 34。
- [Billing 版本时间表](https://developer.android.com/google/play/billing/deprecation-faq)列出的 7.x 常规提交期限已过，8.x 的常规期限为 2027 年 8 月 31 日。未使用 Play Billing 的应用无需据此添加依赖。
- [DEX 要求](https://support.google.com/googleplay/android-developer/answer/18852573?hl=en#Dex)自 **2027 年 2 月 15 日**起适用。普通应用 DEX 超过 10 MB、游戏超过 50 MB 时，每项可用指标均需达到 25%。例如 45.9 MB 的普通应用有 41% 混淆率，这一项超过门槛。若另两项没有数据，Google 仅评估可用项。
- 如需排查保留规则，可参考 [R8 Configuration Analyzer](https://developer.android.com/topic/performance/app-optimization/r8-configuration-analyzer)。AGP 9.3.0 及以上可执行 `./gradlew :app:analyzeReleaseR8Config`。

检查规则随代码发布，无法保证与之后更新的政策或实际提审结果完全一致。

### 版本对比与可分享报告

每次在「Google Play 提审检查」完成分析后，工作台会自动在本地保留最近检查快照，也支持点击「导入基线 JSON」载入之前导出的 `play-review.json`：

- **自动版本对比**：展示与基线版本的安装包体积增减、未压缩 DEX 变化、`targetSdk` / Play Billing 变动、16 KB 需排查 SO 数量变化，以及新增/移除的敏感权限与第三方 SDK。
- **一键分享与归档**：支持「复制 Markdown」（可直接粘贴到飞书、钉钉或 GitHub PR）、「导出 Markdown」、「导出 HTML 报告」（完全离线自包含，支持打印）以及「导出 JSON」（可用于下次版本基线对比）。

## iOS IPA 体检

[![iOS IPA 离线体检界面，展示应用信息、描述文件有效期与 UDID 核对](docs/images/ipa-review.png)](docs/images/ipa-review.png)

打开左侧「应用调试 → iOS IPA 体检」，或直接把 `.ipa` 文件拖到页面任意位置（最大 1 GiB）。所有解析均在本机完成，**无需连接手机，也不依赖 macOS `plutil`**。

| 检查项 | 说明 |
| --- | --- |
| 基础信息 (`Info.plist`) | 自动兼容二进制 `bplist00` 与 XML plist，读取 Bundle ID、显示名、版本号 / Build、最低 iOS 版本、支持设备（iPhone / iPad）、URL Schemes 及 `NSAppTransportSecurity`（提示是否放行 `NSAllowsArbitraryLoads`） |
| 描述文件 (`embedded.mobileprovision`) | 自动判定分发类型（Development / Ad Hoc / Enterprise / App Store）、显示开发团队、App ID、关键 Entitlements 与过期倒计时预警 |
| UDID 白名单核对 | 展开查看完整测试设备 UDID 列表；在顶部搜索框输入或粘贴测试机 UDID，可立即核对该设备是否已打包进当前 IPA |
| 隐私权限描述 | 汇总全部 `NS*UsageDescription` 键与对应提示文案，标出空文案风险 |
| 包体积分析 | 区分「包内占用」与「解压后大小」，按可执行文件/Frameworks、资源图片、多语言、媒体字体等分类展示占比与最大文件 Top 10 |

支持一键「复制 Markdown」或「导出 JSON」归档。

## 崩溃与 ANR 反混淆

[![崩溃与 ANR 历史拉取及 ProGuard/R8 反混淆结果](docs/images/crash-retrace.png)](docs/images/crash-retrace.png)

打开左侧「应用调试 → 崩溃与 ANR」，无需提前开启 Logcat 即可回溯设备上的历史异常：

1. **拉取设备记录**：连接 Android 设备后点击「拉取设备记录」，从系统 DropBox 读取最近的 `data_app_crash` 与 `data_app_anr`，支持按类型和包名/关键词筛选；点击左侧条目即自动载入完整堆栈。
2. **离线反混淆**：也可不连手机，直接在右侧粘贴混淆堆栈并导入 ProGuard / R8 生成的 `mapping.txt`（最大 30 MiB），点击「反混淆还原」即可还原类名、方法名、行号偏移及 R8 内联多帧，支持一键复制或导出 `.txt`。

## 设备与应用调试

| 设备检测 | APK 管理 |
| --- | --- |
| [![处理器、内存、电池、屏幕和存储信息](docs/images/inspection.png)](docs/images/inspection.png) | [![解析、安装和管理 Android 应用](docs/images/debug.png)](docs/images/debug.png) |

| SQLite 数据库（只读） | 文件管理器 |
| --- | --- |
| [![debuggable 应用 SQLite 数据库表结构与分页查看](docs/images/sqlite-viewer.png)](docs/images/sqlite-viewer.png) | [![浏览共享存储目录和上传文件](docs/images/files.png)](docs/images/files.png) |

### 导航与目标选择

左侧图标栏用于切换分类，旁边列出当前设备支持的功能。点击列表右上角的收起按钮可扩大工作区，再点分类图标即可展开。悬停在功能上，点击星标收藏，从图标栏底部的「我的收藏」打开。收藏保存在本机。

用 ↑ ↓ 移动焦点，→ 进入分类，← 返回图标栏，回车打开功能。也可按 **⌘ K / Ctrl K** 跨分类搜索。

点击顶部 Device Center 旁的下拉框，核对序列号并选择设备，再选择目标应用。下拉框的「设备管理」分组包含连接设备、模拟器管理和设备别名与收藏。前台默认每 5 秒检查一次插拔，当前连接断开后保留原目标，避免误操作其他设备。「设备别名与收藏」按连接序列号保存，收藏置顶。无线地址变化后可能需要重新设置。

Android 11 及以上可以无线连接。让电脑和手机处于同一局域网，打开手机的「无线调试 → 使用配对码配对设备」。在工作台输入配对地址、配对端口和配对码，配对成功后使用无线调试主页的**连接端口**连接。两个端口可能不同。

### 按任务找入口

| 想做什么 | 操作 |
| --- | --- |
| 查看硬件 | 在「硬件检测」选择项目，查看命令、参数、兼容处理和原始输出 |
| 安装或对比 | 「应用调试 → APK 管理」先核对设备、版本和签名，再确认安装。「两份 APK 对比」可离线比较版本、权限、ABI 和签名等差异 |
| 备份应用 | 「应用详情与提取」查看 SDK、版本和安装信息。仅提取有权备份的用户安装包，拆分 APK 需逐个保存，备份不含应用数据 |
| 定位页面 | 「当前页面 Activity」复制包名和组件。「UI 布局检查器」可点选截图或搜索资源 ID，仅能看到无障碍树公开的控件 |
| 复现操作 | 「自动化测试」在工作台截图上点击、长按或滑动，可加入导航键、定时等待与基于无障碍树的「等待控件」步骤（可配置超时与出现后自动点击）。脚本支持保存到本机（`.device-center/local/automation-scripts.json`）及 JSON 导入导出；回放失败时会自动截取并展示失败现场截图 |
| 采集问题 | 「实时 Logcat」按应用、级别和关键字筛选。「导出问题现场」可开始复现，操作后结束并导出 ZIP。「崩溃与 ANR」可从设备 DropBox 拉取历史崩溃/ANR，并支持离线导入 ProGuard/R8 `mapping.txt` 反混淆堆栈 |
| 检查 iOS 包 | 「iOS IPA 体检」无需连接手机，拖入 `.ipa` 即可离线查看 `Info.plist`、描述文件过期时间与分发类型、UDID 测试设备白名单、隐私权限与包体积分布 |
| 查看资源与数据 | 「应用数据 → 实时性能监测」每 3 秒采集 CPU、内存、电量与电池温度，可导出 CSV。「SQLite 数据库」通过 `run-as` 只读拉取 debuggable 应用的 `databases/`（自动包含 `-wal`/`-shm`），支持查看表结构、分页数据（BLOB 安全占位）及导出 `.db` / CSV |
| 管理权限 | 「权限与重置」支持授权、撤销和重置权限申请。**清除数据并重启会永久删除应用本地数据**，请先确认序列号和包名 |
| 投屏与录制 | 「设备操控 → 屏幕投屏」始终可见，选中在线 Android 设备后可启动独立 scrcpy 窗口、截图和录屏。截图历史可画框、自由标注、撤销、滑动对比同尺寸截图并导出 PNG |
| 调整系统 | 「系统参数快捷调节」可改动画、字体、触摸显示和休眠时间。更改会保留在手机上，部分厂商限制写入 |
| 调试网络 | 「系统与文件」支持 TCP 正向和反向转发。用完请移除映射。Wi-Fi 页面默认读取接口信息，主动检测才会访问 1.1.1.1 和 example.com |

### 文件与文本

| 文件管理器 | ADB 输入 |
| --- | --- |
| [![浏览共享存储目录和上传文件](docs/images/files.png)](docs/images/files.png) | [![向手机当前输入框发送文本](docs/images/input.png)](docs/images/input.png) |

- **推送文件**可直接点选常用目录、手动输入或点击「从设备选择目录」，进入文件夹后点「选择当前目录」。iOS 模拟器需先选目标应用，可浏览 Documents、Library/Caches 和 tmp。确认路径后点「推送到设备」。
- **文件管理器**支持浏览与筛选共享存储、上传下载、新建文件夹和重命名。删除操作无法撤销，目录必须为空。「文件推送与下载」支持多选文件。
- **ADB 输入**需要先在手机点选目标输入框。电脑上按回车发送单行文本。中文和 Emoji 需要在手机上安装、启用并选中 ADB Keyboard。常用条目只填入文本，确认后再发送。
- **快捷输入**可分组管理。敏感字段遮罩仅用于界面显示，源码模式下预设保存在本机明文文件 `.device-center/local/quick-text.json`。不要输入实际密码或验证码，也不要分享本机配置目录。

点击右上角放大镜，或按 **⌘ K / Ctrl K** 搜索功能，方向键选择，回车打开。「开发者工具箱」支持 JSON、URL、Base64 和时间戳转换。「应用设置中心」可调整自动识别间隔、侧栏密度和动效。

### iOS 支持范围

iOS Simulator 支持启动与关闭、应用管理、统一日志、Deep Link、截图、录屏、剪贴板和沙盒文件传输。可安装为模拟器构建的本地 `.app` 或包含单个 `.app` 的 ZIP。普通 iPhone 的 IPA 无法直接安装到模拟器。文件操作限于应用的 `Documents`、`Library/Caches` 和 `tmp`。iOS 真机目前仅提供识别与基础信息。

## 常见问题

| 现象 | 先检查 |
| --- | --- |
| 手机未显示或显示 unauthorized | 用 `adb devices -l` 确认连接，解锁手机并接受授权，检查线缆是否支持数据传输 |
| AAB 能检查但无法安装 | 检查使用 base 清单。安装需要生成通用 APK，另需 Java、bundletool、unzip 和 `~/.android/debug.keystore`。调试签名可能无法覆盖正式版 |
| 提审页缺少混淆比例 | 检查 AAB 是否包含 R8 构建统计。普通 APK 通常不含这份元数据，请进一步核对发布构建或 Play Console |
| 双击启动脚本提示权限不足 | 在仓库根目录执行 `chmod +x start.command`，或直接用 Dart 启动 |
| Finder 列表中的应用图标仍花屏 | 先检查新打包的 `dist/macos/Device Center.app`。如仅「应用程序」里的旧副本异常，退出应用并替换旧副本。确认 Finder 没有复制任务后，可按住 Option 右键点击 Dock 中的 Finder，选择「重新开启」 |
| 桌面应用提示服务退出 | 核对芯片架构、系统版本与下载来源，查看 macOS 控制台中的服务日志。仅凭退出码无法确定原因 |

## 开发与验证

后端入口为 [bin/server.dart](bin/server.dart)，网页位于 [public](public/)，macOS 外壳位于 [macos/Sources](macos/Sources/)。服务端校验本机请求来源、上传大小和目标路径，通过受限命令调用设备工具。请勿将本地端口转发至公网。

```bash
python3 scripts/check.py
# 已安装 Playwright 和 Chromium 时运行浏览器回归
python3 scripts/check.py --browser
# 生成用于安装流程集成测试的样包，再传入命令输出的目录
dart run test/android_features_test.dart --fixtures
python3 scripts/check.py --fixtures /path/to/fixtures
```

如需指定测试环境，可设置 `DEVICE_CENTER_PLAYWRIGHT` 和 `DEVICE_CENTER_CHROMIUM`。分享源码时用 `python3 scripts/package.py /tmp/device-center-source.zip`，避免带入本机预设、日志与工具二进制。
