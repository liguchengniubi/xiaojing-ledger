# 上传、Git 与后续更新（给福程的手册）

## 先给结论

| 你的问题 | 建议 |
| --- | --- |
| 第一次怎么放到 GitHub？ | **先用网页上传**，10 分钟就能装到手机；不用先学 Git 命令 |
| 要不要练 Git？ | **要练，但不急在今晚。** 它对你的 GitHub、AI 产品经理路线都有用 |
| 从哪开始练？ | 先用 GitHub 网页把账本用起来；再拿一个练习仓库学「单人 5 步」 |
| 会不会把账本弄丢？ | 正常更新不会。账目在手机浏览器里，代码在 GitHub 上，两套东西 |
| 更新一次会不会很麻烦？ | 以后改代码：改版本号 → 上传/推送 → 等 1–3 分钟 → 手机重开一下 |

一句话：**网页上传是“先上车”，Git 是“以后自己会开车”。两件事不冲突。**

---

## 一、先搞懂：GitHub 上到底放了什么

小鲸账本分成两部分：

1. **应用代码**：`index.html`、`app.js`、`core.js`、`styles.css`、`sw.js`、图标等。它们放在 GitHub 上，由 GitHub Pages 当成静态网站对外提供。
2. **你的账本数据**：只存在你手机 Chrome 的本地存储里。它**不在** GitHub 上，也不跟着代码上传。

所以：

- 更新代码 = 给手机换一个更新后的“空账本外壳”，**不会清空你的记录**；
- 换手机 / 清除浏览器数据 = 记录可能丢，要靠 **导出 JSON 备份** 再恢复；
- GitHub 仓库公开也没关系：别人打开同一个网址，看到的是他们自己手机上的空账本，看不到你的记录。

> 不要上传真实账单导出文件、真实备份 JSON、银行卡截图、密码或 Token。仓库里只放代码、说明文档和用示例数据生成的截图。

---

## 二、网页上传的完整流程（推荐第一次用）

### 第一次发布

1. 登录 GitHub，右上角 `+` → **New repository**。
2. 仓库名填 `xiaojing-ledger`，选 **Public**。
3. 下面的 “Add a README file” 等选项可以都不勾，直接 **Create repository**。
4. 在仓库页面点 **Add file → Upload files**。
5. 打开你电脑上的 `xiaojing-ledger` 文件夹，**选中文件夹里面的全部内容**（不是选中文件夹本身），拖进网页的上传区域：
   - `index.html`
   - `styles.css`
   - `core.js`
   - `app.js`
   - `sw.js`
   - `manifest.webmanifest`
   - `icons` 文件夹
   - `.nojekyll`（可选；Windows 默认隐藏，可在资源管理器“查看 → 显示 → 隐藏的项目”里勾出来）
   - `docs`、`tests`、`README.md` 可以一起传，也可以不传
6. **关键检查**：上传列表里应该是 `index.html`、`icons/icon-192.png` 这样的路径，**不是** `xiaojing-ledger/index.html`。如果多套了一层文件夹，提交后 Pages 会找不到首页；删掉重新上传，或把内容移到仓库根目录。
7. 页面底部填提交说明，例如 `小鲸账本 v1.0.1`，点绿色 **Commit changes**。
8. 打开仓库 **Settings → Pages**：
   - Source 选 `Deploy from a branch`
   - Branch 选 `main`，目录选 `/ (root)`
   - 点 **Save**
9. 等 1–3 分钟，Pages 页面顶部出现网址：  
   `https://<你的用户名>.github.io/xiaojing-ledger/`
10. 手机 Chrome 打开这个网址；等页面完整加载；点 Chrome 右上角 `⋮` → **安装应用** / **添加到主屏幕**。

### 网页更新（以后改了代码）

1. 先导出一次账本 JSON 备份（习惯动作）。
2. 确认要更新的文件已经按 README 的「升级时的小提醒」改好版本号（如果不知道改哪，把文件发我处理）。
3. 打开仓库 → **Add file → Upload files** → 拖入**同名文件** → Commit changes。
4. GitHub Pages 自动重新发布，等 1–3 分钟。
5. 手机上的小鲸账本**在线状态下关闭重开两次**（或刷新两次），让新的 Service Worker 接管缓存。
6. 打开确认版本与页面正常；账本记录仍在。

> 网页上传其实也会在后台创建一个 commit（提交记录）。所以你并没有绕开 Git 的逻辑，只是让 GitHub 网页替你执行了命令。

---

## 三、Git 是什么？用一张图看懂

Git 是一个**版本管理工具**：它会在你电脑上给文件夹拍“带说明的快照”，需要时可以回退、对比、上传。

```text
你的文件夹（工作区）
   │  git add .            ← 挑出这次要打包的文件
   ▼
暂存区（staging area）
   │  git commit -m "说明"  ← 拍一张快照，存在本地
   ▼
本地仓库（.git 文件夹）      ← 有完整历史，可回退
   │  git push             ← 把快照上传到 GitHub
   ▼
GitHub 远程仓库              ← GitHub Pages 自动发布成网站
```

几个词：

| 词 | 白话 |
| --- | --- |
| 仓库（repository / repo） | 一个带历史记录的项目文件夹 |
| commit（提交） | 一次“带说明的存档点”，不是上传单个文件 |
| push（推送） | 把本地的新存档点传给 GitHub |
| pull（拉取） | 把 GitHub 上别人改过的内容拉回本地 |
| clone（克隆） | 把 GitHub 仓库完整下载到本地，并自动带上 Git 历史 |
| branch（分支） | 一条平行开发线；你一个人做，只用 `main` 就够 |
| merge（合并） | 把分支合回主线；以后需要时再学 |
| origin | 你给远程仓库地址起的默认名字 |
| GitHub Pages | GitHub 免费提供的静态网站托管服务 |

### 单人维护只需要知道的命令

```powershell
# 第一次（在项目文件夹里执行）
git init -b main
git add .
git commit -m "小鲸账本 v1.0.1"
git remote add origin https://github.com/<你的用户名>/xiaojing-ledger.git
git push -u origin main

# 以后每次修改后（平时只用这 4 条）
git status                  # 看改了哪些文件
git add .                   # 把改动放进本次提交
git commit -m "改了什么"     # 本地存档
git push                    # 上传到 GitHub
```

第一次 commit 前如果提示没有身份：

```powershell
git config --global user.name "你的名字"
git config --global user.email "你的 GitHub 邮箱或 noreply 邮箱"
```

> 如果你同时在网页上改过仓库，下次本地操作前先 `git pull`，再修改、提交、推送。**最省心的做法：一段时间内只用网页上传，或只用本地 Git，不要两边同时改。**

---

## 四、怎么练 Git 最不吓人

### 第 1 步：本地 10 分钟（不联网）

新建一个空练习文件夹，在终端进入后：

```powershell
git init -b main
echo "第一版" > hello.txt
git status
git add hello.txt
git commit -m "第一次提交"
echo "第二版" >> hello.txt
git status
git add .
git commit -m "改了一行"
git log --oneline
```

看到两条提交记录、能读懂 `status` 的三行提示，就算入门了。

### 第 2 步：练习仓库（随便折腾）

1. 新建一个 GitHub 仓库 `git-practice`；
2. 把上面的练习文件夹用 `git push` 推上去；
3. 改文件 → add → commit → push；
4. 在 GitHub 的 **Commits** 页面看每次改动。

### 第 3 步：再动真项目

- 方式一：把真实仓库 `git clone` 到一个新文件夹，改一行 README，commit、push，看 GitHub Pages 能不能更新；
- 方式二：继续网页上传，等熟悉了再切到 Git；
- 方式三：用 **GitHub Desktop** 或 **VS Code 的源代码管理面板**，点按钮完成 add / commit / push，原理和命令行完全一样，只是不用背命令。

暂时不用学：`rebase`、`cherry-pick`、子模块、复杂冲突处理。一个人维护静态网站，用不到那么多。

---

## 五、后续维护清单

### 平常使用（不需要部署）

- 每天记账、每周导入账单、每月导出一次 JSON 备份；
- 这些操作和 GitHub 没关系，不需要重新上传。

### 修改了应用代码要更新时

1. 导出账本 JSON 备份；
2. 修改文件：
   - `core.js` 顶部的 `APP_VERSION` 加一；
   - `sw.js` 顶部的 `CACHE_NAME` 加一（例如 `xiaojing-ledger-v1.0.2-1`）；
   - 这是为了让手机上的 PWA 知道“有新版本，要换缓存”；
3. 网页上传或 `git push`；
4. 等 1–3 分钟，确认 Pages 地址能打开；
5. 手机 PWA 在线关闭重开两次；
6. 账本数据应该原样保留；若页面不对，先导出备份再排查。

只改 README、docs 下的说明文档时，不必改缓存版本，也不用担心手机端。

### 几条维护原则

- **保持仓库名和网址不变**。装了 PWA 后，手机账本数据是按网址存放的；改名换网址后旧数据不会自动跟过去，得导出再导入。
- 手机应用可以离线用，但**不要清浏览器站点数据**；换手机前先导出备份。
- 本地电脑上的 `xiaojing-ledger` 文件夹是你的“母本”，留好别删。
- GitHub Pages 偶尔构建慢或失败：先等几分钟，再看仓库的 **Actions / Pages** 状态；恢复后手机端会重新拉到正常页面。

---

## 六、你可能担心的几件事

**1. 仓库公开会不会泄露隐私？**  
不会泄露账本。公开的只是代码和示例截图；账目存在你手机浏览器里。注意不要上传真实账单文件、真实备份 JSON、带真实记录的截图。

**2. 上传错文件 / 覆盖错了怎么办？**  
GitHub 每次提交都有历史。打开仓库的 **Commits**，找到上一次正常的提交，可以把文件恢复回来；本地母本也还在。先别点 Delete repository。

**3. GitHub 挂了怎么办？**  
已经装好的手机 PWA 不依赖实时网络也能打开（第一次在线加载完成后有离线缓存）；但新设备首次安装、网页更新会暂时受影响。手机数据不受影响。

**4. 更新代码会清空账本吗？**  
不会。更新只替换应用外壳；只要域名、路径和本地存储键没变，手机里的 `xiaojing-ledger:data:v1` 还在。不过升级前导出备份仍然是最稳的习惯。

**5. 会不会把手机里的账本传到 GitHub？**  
不会。应用自身没有网络接口，CSP 也禁止了外部连接；上传到 GitHub 的只有你手动选择的应用文件。

---

## 七、给你的节奏建议

- **今晚 / 明天**：照第二节用网页上传，先把账本装到手机用起来；
- **等不忙的时候（周末或假期）**：按第四节用 20–30 分钟练一遍 Git，再决定要不要把项目切到 Git 本地维护；
- 如果你更想先把账本用顺：继续网页上传完全可以，不会耽误你的 AI 产品经理路线。

如果你愿意，也可以以后让我一步步陪你走：你负责建仓库、登录 GitHub，我帮你核对上传后的文件结构、Pages 状态和手机安装结果。
