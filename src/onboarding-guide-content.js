(() => {
  const step = (id, title, body, { target, where, surface = "page", advance = "next" } = {}) => ({
    id,
    title,
    body,
    where,
    target,
    surface,
    advance
  });

  const settings = step(
    "appearance",
    "把论坛调成你最顺眼的样子 (｡•̀ᴗ-)✧",
    [
      "Reborn 风格：清爽卡片排布；ASCII / BBS 风格：复古字符味拉满",
      "两套风格都能切白昼/黑夜（还支持定时自动切），主色副色也能自己调"
    ],
    {
      target: [
        '[role="radiogroup"][aria-label="界面风格"]',
        ".cc98-rebuild-nav [data-cc98-settings-link]"
      ],
      where: "顶栏 → 插件设置 → 界面风格、明暗与配色"
    }
  );

  const openTopic = step(
    "open-topic",
    "先从列表里点开一条帖子试试",
    [
      "直接点一下高亮的帖子标题",
      "开着侧拉窗时，帖子会从右边滑出来，左边列表和滚动位置原封不动留着"
    ],
    {
      target: [
        '[data-home-section-kind="hot"] a.cc98-rebuild-card-title[href]',
        ".cc98-rebuild-card a.cc98-rebuild-card-title[href]"
      ],
      where: "首页十大、新帖等列表 → 帖子标题",
      advance: "click"
    }
  );

  const drawer = step(
    "drawer",
    "左右分屏刷帖，刷哪边都不打架",
    [
      "左边列表、右边看帖，两边各滚各的互不打扰",
      "拖中间的分隔线可以随便调宽窄",
      "点侧窗右上角刷新，只刷新当前帖子，左边列表不会跑偏",
      "关掉侧窗，原列表还在你刚才刷到的地方"
    ],
    {
      target: [".cc98-topic-drawer-ready .cc98-topic-drawer-header"],
      where: "帖子侧窗 → 右上角（不想用侧窗，可在「插件设置 → 浏览与阅读」关掉）"
    }
  );

  const search = step(
    "topic-search",
    "长帖找内容，不用一页页翻到眼花",
    [
      "支持按正文关键词、楼层作者，甚至 `[ac01]` 这种表情编号搜全帖",
      "点确认后才会按页低频读取，避免给站里添负担",
      "搜出来的结果点一下，直接跳回原楼层"
    ],
    {
      target: [".cc98-topic-search-entry"],
      where: "帖子分页栏 → 全文搜索",
      surface: "either"
    }
  );

  const readLater = step(
    "read-later",
    "来不及细看？先丢进「稍后再看」",
    [
      "帖子卡片上顺手点一下「稍后再看」，就会收进本地清单，不用到处存链接",
      "有空了点顶栏的「稍后再看」，接着读或者清理已读都很方便"
    ],
    {
      target: [
        '.cc98-rebuild-nav a[href*="#cc98-reborn-read-later"]',
        ".cc98-rebuild-read-later-button"
      ],
      where: "帖子卡片 → 稍后再看；顶栏 → 稍后再看"
    }
  );

  const editor = step(
    "dual-editor",
    "上面所见即所得，下面直改 UBB 源码",
    [
      "上区：直接像普通文档一样写字、贴图、调格式",
      "下区：实时同步 UBB 源码，带语法高亮和行号，查嵌套标签超清楚",
      "两边改的其实是同一份内容，怎么顺手怎么来"
    ],
    {
      target: [".cc98-rebuild-native-dual-ubb-workspace .cc98-rebuild-dual-ubb-header"],
      where: "发帖或回帖 → 双区 UBB 编辑器",
      surface: "either"
    }
  );

  const drafts = step(
    "drafts",
    "双草稿本，写长文再也不怕手滑没了",
    [
      "自动历史：边写边帮你记，每个来源最多留最近 50 步，随时回溯",
      "手动保存：点「保存草稿」就能长期留档，以后在「手动保存」里翻出来接着写"
    ],
    {
      target: [".cc98-notebook-tabs", ".cc98-rebuild-editor-draftbar"],
      where: "发帖或回帖编辑器 → 草稿本",
      surface: "either"
    }
  );

  const mention = step(
    "mention",
    "敲个 @，丝滑挑人不用背 ID",
    [
      "上下两区都能直接敲 @ 呼出候选",
      "啥也不输会优先推荐最近联系人、关注和粉丝；输数字优先匹配精确 UID，也能搜用户名",
      "选中自动补好格式，不用自己在 @ 后面补空格"
    ],
    {
      target: [
        '#cc98-editor-mention-picker[aria-label="提及用户"]',
        ".cc98-rebuild-native-dual-ubb-workspace .cc98-rebuild-dual-ubb-header"
      ],
      where: "双区编辑器 → 输入 @",
      surface: "either"
    }
  );

  const archive = step(
    "archive",
    "好帖怕删？给它存一份本地快照",
    [
      "三种存法任选：只存主楼、主楼+十大热评，或者整帖全页打包",
      "音视频和附件按需勾选，默认不硬塞占空间",
      "点确认后才开始读取，只保存你当前账号能看到的内容，数据全存在本地"
    ],
    {
      target: [".cc98-topic-archive-entry"],
      where: "帖子分页栏 → 存档本帖",
      surface: "either"
    }
  );

  const editions = [
    {
      id: "quick",
      title: "老用户速通",
      summary: "之前就用过 Reborn？直接看 1.0.0 几个最值得知道的新变化！",
      chapters: [
        {
          id: "changes",
          title: "1.0.0 新东西速览 ( •̀ ω •́ )✧",
          summary: "侧窗独立刷新、双草稿本防丢、三种存档范围。",
          overview: [
            {
              title: "侧窗独立刷新",
              summary: "点侧窗右上角刷新，只重载当前这帖，左边帖子列表稳稳不动。"
            },
            {
              title: "双草稿本防丢",
              summary: "自动历史帮你留最近 50 步；重要长文还能手动另存，长期躺着不怕丢。"
            },
            {
              title: "存档能挑范围了",
              summary: "只存主楼、主楼+十大热评，或者整帖全收，按需选就行。"
            }
          ],
          steps: [drawer, drafts, archive]
        }
      ]
    },
    {
      id: "standard",
      title: "日常顺手路线",
      summary: "从点开帖子、看帖搜索，到稍后再看和换皮肤，走一遍每天都会用到的功能。",
      chapters: [
        {
          id: "essentials",
          title: "基础引导",
          summary: "帖子侧窗、帖内全文搜索、稍后再看和外观设置。",
          steps: [openTopic, drawer, search, readLater, settings]
        },
        {
          id: "editor",
          title: "顺便看看双区编辑器",
          summary: "可选小加餐：认认上下双区和 @ 选人，纯参观不会发帖～",
          optional: true,
          steps: [editor, mention]
        }
      ]
    },
    {
      id: "full",
      title: "全功能按章翻",
      summary: "一共 7 个主题，想学哪块直接点哪章，不用从头看到尾。",
      chapters: [
        {
          id: "appearance",
          title: "外观与浏览",
          summary: "换皮肤配色、玩转右侧帖子侧拉窗。",
          steps: [settings, openTopic, drawer]
        },
        {
          id: "reading",
          title: "看帖与看图",
          summary: "风评合计、顺藤摸瓜看对话、帖内搜词、大图缩放。",
          steps: [
            step(
              "reputation",
              "赞踩一眼看清，风评自动帮你算好",
              [
                "点赞、点踩和评分分开展示，红绿涨跌很直观",
                "展开楼层评分记录后，插件会自动把这一楼的净风评合计出来，不用心算啦"
              ],
              {
                target: [
                  ".cc98-rebuild-awards-total",
                  ".cc98-rebuild-awards-header",
                  ".cc98-rebuild-score-action"
                ],
                where: "帖子 → 有评分记录的楼层 → 风评合计",
                surface: "either"
              }
            ),
            step(
              "conversation",
              "顺着引用，一键理清吵架/聊天的来龙去脉",
              [
                "点「查看对话」，自动把上下游引用串成一棵对话树",
                "需要其他页的楼层时会按需低频读取"
              ],
              {
                target: [".cc98-rebuild-conversation-action"],
                where: "帖子 → 有引用关系的楼层 → 查看对话",
                surface: "either"
              }
            ),
            search,
            step(
              "image-viewer",
              "看大图，滚轮放大、按住就能拖",
              [
                "点开正文图片进入大图查看器，支持滚轮缩放、鼠标拖拽看细节",
                "还可以顺手旋转、切图或复制保存，看完点关闭就行"
              ],
              {
                target: [
                  ".cc98-image-viewer-stage img",
                  ".cc98-rebuild-post-body img.cc98-rebuild-content-image"
                ],
                where: "含图片的帖子 → 正文图片 → 图片查看器",
                surface: "either"
              }
            )
          ]
        },
        {
          id: "saving",
          title: "收藏与备份",
          summary: "稍后再看、帖子本地快照、收藏表情包/美图、分享收藏夹。",
          steps: [
            readLater,
            archive,
            step(
              "image-favorites",
              "遇到好图/表情包？单存图片不用存整帖",
              [
                "正文图片和大图查看器里都能一键收藏图片",
                "之后去「我的收藏 → 图片收藏」能看原帖来源、写备注，发帖时还能直接从表情栏插图"
              ],
              {
                target: [
                  ".cc98-image-viewer-favorite",
                  ".cc98-image-favorites-region",
                  ".cc98-image-favorite-button"
                ],
                where: "正文图片或大图查看器 → 收藏图片；我的收藏 → 图片收藏",
                surface: "either"
              }
            ),
            step(
              "favorite-share",
              "把一整组宝藏收藏打包分享给朋友",
              [
                "选中收藏分组就能生成一串分享码（只含分组名、帖号和标题，不含账号信息）",
                "拿到别人的分享码先预览列表，选好目标分组确认后才会批量导入"
              ],
              {
                target: ["[data-favorite-share-open]"],
                where: "个人中心 → 我的收藏 → 分享收藏夹"
              }
            )
          ]
        },
        {
          id: "writing",
          title: "发帖与编辑",
          summary: "上下双区 UBB 编辑器、防丢草稿本、丝滑 @ 选人。",
          steps: [editor, drafts, mention]
        },
        {
          id: "people",
          title: "私信与用户",
          summary: "置顶常聊的人、私信里写 UBB、给友友悄悄记备注。",
          steps: [
            step(
              "messages",
              "常联系的小伙伴，直接置顶不走丢",
              [
                "左边会话列表、右边聊天框，切人更顺手",
                "点联系人旁边的图钉就能置顶；按论坛账号分开保存，切号也不会串台"
              ],
              {
                target: [".cc98-message-pin", ".cc98-message-pins-list"],
                where: "消息中心 → 私信 → 联系人列表"
              }
            ),
            step(
              "message-editor",
              "私信也能用 UBB 排版啦",
              [
                "输入框上面的工具栏可以直接加常用 UBB 格式",
                "这里只是带你认个门，不会偷偷发消息出去哦～"
              ],
              {
                target: [".cc98-rebuild-native-message .cc98-rebuild-message-editor-toolbar"],
                where: "消息中心 → 私信 → 打开会话 → 输入区"
              }
            ),
            step(
              "user-notes",
              "记不住友友是谁？悄悄给 TA 贴个备注",
              [
                "在用户主页或关注列表点「备注」就能记一笔",
                "备注只存在你本地且按账号隔离，别人完全看不到；原用户名也会照常显示"
              ],
              {
                target: ['.cc98-user-note-button[data-user-note="edit"]', ".cc98-user-note-edit"],
                where: "用户主页，或个人中心 → 我的关注 → 备注"
              }
            )
          ]
        },
        {
          id: "check-in-and-gifts",
          title: "签到与赠米",
          summary: "自动签到和批量赠米入口，开不开、转不转全听你的。",
          steps: [
            step(
              "auto-sign-in",
              "想不想一开论坛自动签到，全听你的",
              [
                "签到页里的「打开论坛时自动签到」按当前账号独立设置",
                "喜欢自己点签到的也没关系，引导绝对不会动你的开关"
              ],
              {
                target: [".cc98-rebuild-auto-signin label"],
                where: "账号菜单 → 签到 → 打开论坛时自动签到"
              }
            ),
            step(
              "bulk-gift",
              "发米神器：按帖子楼层批量赠米",
              [
                "在转账系统填进帖子链接或帖号，自动按楼层拉出名单",
                "先预览收款人、总扣除和手续费，确认没问题点执行才会真的转出"
              ],
              {
                target: [".cc98-bulk-gift-open"],
                where: "个人中心 → 转账系统 → 批量赠米"
              }
            )
          ]
        },
        {
          id: "filtering",
          title: "本地屏蔽规则",
          summary: "按版面、标题、用户，甚至赞踩风评组合条件清净刷帖。",
          steps: [
            step(
              "blocking",
              "清净刷帖：按版面、标题或用户精准眼不见心不烦",
              [
                "版面可以整版屏蔽，标题支持关键词和正则表达式",
                "用户屏蔽按用户 ID 精确匹配（旧的纯数字规则仍按 UID 匹配），引用里由 TA 发的内容也能一并折叠"
              ],
              {
                target: [
                  ".cc98-rebuild-blacklist-tabs",
                  "#openBlacklist",
                  ".cc98-rebuild-blacklist-nav-entry"
                ],
                where: "插件设置 → 屏蔽规则 → 管理屏蔽规则"
              }
            ),
            step(
              "content-conditions",
              "想要更精细？试试组合「发言条件」",
              [
                "可按正文词、表情出现次数、风评、赞踩数和赞踩比自动折叠内容",
                "支持用「且 / 或 / 非」自由拼逻辑，所有规则只在本地生效"
              ],
              {
                target: [".cc98-content-rule-quick", ".cc98-rebuild-blacklist-tabs"],
                where: "屏蔽规则 → 发言条件"
              }
            )
          ]
        }
      ]
    }
  ];

  globalThis.CC98RebornOnboardingContent = { editions };
})();
