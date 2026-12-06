# 插件补丁保管员（plugin-patch-keeper）

Keeps every local tweak made to third-party DSH plugins in one place, and re-applies it automatically the next time DSH starts after a plugin update has overwritten the file. Each patch is identified by a hash or a marker string, so a re-run never double-applies, and an upstream rewrite is reported as a conflict instead of silently corrupting the file.

聊天机器人用到的所有插件，凡是主人或机器人改过的地方，都收在这里。插件作者更新、把文件覆盖掉之后，装备包会在下次 DSH 启动时把改动重新打上。

**这个版本默认不带任何补丁**：装上去不会改动任何已安装的插件，只提供存放和自动重打的机制。补丁要自己加，写法见下。

## 两种补丁

**代码型**（`patches/*.mjs`）：适合小范围替换。补丁自带 `apply(source)`，用一个 marker 字符串判断是否已经打过。

```js
export default {
  id: '唯一-id',
  title: '一句话说明',
  target: { package: '包名', file: '相对路径' },
  marker: '打过之后文件里必然出现、上游不会有的字符串',
  apply(source) { /* 返回新源码，null 表示不用改 */ },
}
```

改完在 `lib/index.js` 的 `PATCHES` 数组里登记一行。

**记录型**（`patches/records/*.json`）：更通用的写法，存「原版 → 改过」的 unified diff 和两个 sha256，不用手写转换函数。用命令生成：

```bash
# 在插件包目录下执行
node lib/record.mjs \
  --package local-dream --file lib/tools.mjs \
  --base /path/改动前的副本 [--current /path/改过的文件] [--title "一句话说明"]
```

不给 `--current` 就用 profile 里当前安装的那份。生成前会自检：把补丁打在原版上必须正好等于改过的版本。

## 启动时怎么判断

每条补丁按哈希走四种结果，都写进 `~/.dsh/plugin-patch-keeper/kit.log`：

| 状态 | 含义 |
| --- | --- |
| `already` | 文件已经是处理过的样子，跳过 |
| `applied` | 文件还是原版，干净地打上，备份为 `.bak-kit-<时间>` |
| `applied-on-new` | 上游改过文件，原位置对不上，按上下文挪位仍打上了 |
| `conflict` | 上游改得太多，打不上：保留上游版本，只记日志，等人工处理 |

`applied-on-new` 之后会把结果哈希记进 `~/.dsh/plugin-patch-keeper/state.json`，下次启动不会重复打。

## 装了什么、排在哪

- 装好后在 profile 的 `dsh.profile.bundles` 里；如果某个补丁需要先于目标插件落盘，把它挪到那个插件前面。
- 启动日志：`~/.dsh/plugin-patch-keeper/kit.log`
- 状态：`~/.dsh/plugin-patch-keeper/state.json`

## 自带补丁

没有。公开版本装上去什么都不改。

要加自己的补丁：代码型放一个 `patches/<id>.mjs`，在 `lib/index.js` 里 import 后加进 `PATCHES`；记录型直接放进 `patches/records/`。改完重启 DSH。

## 不重启、立刻补一遍

```bash
# 在插件包目录下执行
node lib/apply-now.mjs
```

已经加载进内存的插件不会因为文件改了而变，要看到效果仍需重启引擎。

## 注意

- 记录型补丁靠上下文匹配，上游大改时会判 `conflict`，这时补丁不会写坏上游文件，但你的改动也暂时没生效，需要手动看一眼再重记。
- 备份文件留在插件目录里，确认稳定后可以删。

## 装到另一台机器（比如电脑上的 DSH）

这个插件是纯 ESM，没有运行时依赖，整个目录拷过去就能用。

1. 把 `plugin-patch-keeper` 整个目录放到那台机器的任意位置。
2. 装进 profile：

```bash
dsh plugin --profile <你的 profile> add <plugin-patch-keeper 目录>
```

3. 打开该 profile 的 `package.json`，把 `plugin-patch-keeper` 挪到 `dsh.profile.bundles` 数组的第一位（命令行安装会追加到末尾）。
4. 重启 DSH。

注意：

- `patches/records/` 里的补丁会跟着目录一起走；记录型补丁按哈希判断，目标插件的版本不同就可能判 `already`、`applied` 或 `conflict`，不会把文件写坏。
- 代码型补丁依赖上游具体字符串，版本差太多会记录失败并跳过。
- `state.json` 和 `kit.log` 在各自的 `~/.dsh/plugin-patch-keeper/` 下，不随目录走，每台机器独立。
- 如果那台机器的 DSH 版本不在 `engines.dsh` 允许范围内，安装会被拦下；确认兼容后可以手动放宽这一行。
