# 语料样例（结构演示用）

这不是完整语料库，只是让人 clone 仓库后能看清五张维护表长什么样、字段怎么填。完整语料见 Releases 里的发布包。

## 文件

| 文件 | 行数 | 说明 |
|---|---:|---|
| tables/法律依据.csv | 21 | 7 部法规的条文，覆盖民法典、人民调解法、消保法、物业条例、婚家解释、继承解释、工伤保险条例；含规则引用到的那一条 |
| tables/案例.csv | 10 | 四类案例：指导 3、典型 3、裁判 3、调解 1 |
| tables/调解指引.csv | 3 | 按纠纷类型编写的调解答疑 |
| tables/文书模板.csv | 3 | 调解协议书、司法确认提示、结构定义 |
| tables/业务规则.csv | 3 | 三个规则组各一条 |

表头与完整库完全一致，包含 `关键词` 列，可直接被 `content.ts` 读取。这批样例已跑过 `check`，40 条全部通过。

## 怎么用

### 只看结构

直接用 Excel 或 WPS 打开 `tables/*.csv`。编码是 UTF-8 带 BOM，双击不会乱码。

### 用这批样例跑一次受控发布

```bash
# 1. 复制到一个独立的工作目录，别动 content/private
mkdir -p /tmp/sample-work && cp content/sample/tables/*.csv /tmp/sample-work/

# 2. 校验
npm exec tsx -- apps/server/scripts/content.ts -- check --dir /tmp/sample-work --release-id sample-20261117

# 3. 审核（会按核心字段完整度重标状态，缺项的留草稿）
npm exec tsx -- apps/server/scripts/content.ts -- approve --dir /tmp/sample-work --release-id sample-20261117 --by <审核人> --on 2026-11-17 --confirm "我已逐条核对内容"

# 4. 发布到本地目录
npm exec tsx -- apps/server/scripts/content.ts -- publish --dir /tmp/sample-work --release-id sample-20261117 --releases content/sample/releases
```

生成后把 `HESHILAO_RELEASES_DIR` 指向 `content/sample/releases`，后端就会加载这批样例。

## 与完整库的差别

| 项 | 样例 | 完整库 |
|---|---:|---:|
| 法条 | 21 | 561 |
| 案例 | 10 | 2043 |
| 调解指引 | 3 | 16 |
| 文书模板 | 3 | 3 |
| 业务规则 | 3 | 15 |

完整库下载：[corpus-v9-20261117](https://github.com/liujunchao-nju/heshilao-mediation-assistant/releases/tag/corpus-v9-20261117)，解压到 `content/releases/` 即可。

## 注意

- 这里的内容是从完整库摘出来的真实条目，不是编造的示意数据，所以可以拿来验证字段格式。
- 但**不要**把生产数据写进这个目录。真实维护在 `content/private/`，该目录被 gitignore 排除。
- 案例正文含公开裁判文书内容，仅限本项目内部使用。
