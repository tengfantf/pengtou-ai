import { locale } from "./language";
// WorkBuddy caches opaque server IDs. Classify known operations by purpose only.
const catalog = new Map();
function category(cn, en, summary, description, entries) {
  for (const [id, [zh, english]] of Object.entries(entries)) {
    catalog.set(id, [
      [cn, zh],
      [en, english],
      { key: en, names: [cn, en], summaries: [summary, description] },
    ]);
  }
}
category(
  "云服务",
  "Cloud services",
  "管理云数据库、应用用户、模型和存储",
  "Manage databases, users, models and storage",
  {
    workbuddy_cloudservice_db_list_tables: [
      "查看云数据库的表、注释和行级安全状态",
      "List database tables, comments and row security status",
    ],
    workbuddy_cloudservice_db_describe_table: [
      "查看数据表的字段、类型和主键",
      "Inspect columns, types and primary keys",
    ],
    workbuddy_cloudservice_db_exec_sql: [
      "在云数据库执行 SQL，可查询或修改数据",
      "Run SQL to read or change cloud data",
    ],
    workbuddy_cloudservice_db_list_rls: [
      "查看数据库行级访问策略",
      "List row-level access policies",
    ],
    workbuddy_cloudservice_user_list_end_users: [
      "查看当前应用的登录用户列表",
      "List the app’s end users",
    ],
    workbuddy_cloudservice_llm_list_models: [
      "查看应用可用的 AI 模型和输入输出限制",
      "List available AI models and their limits",
    ],
    workbuddy_cloudservice_storage_list_owners: [
      "查看云存储的顶层目录",
      "List top-level cloud storage folders",
    ],
    workbuddy_cloudservice_storage_list_objects: [
      "查看云存储指定路径下的文件和子目录",
      "List cloud files and subfolders",
    ],
  },
);
category(
  "云盘",
  "Cloud drive",
  "搜索、上传、下载和管理文件与文件夹",
  "Find, transfer and organize files and folders",
  {
    "tdrive.file_rename": [
      "重命名文件或文件夹，位置不变",
      "Rename a file or folder in place",
    ],
    "tdrive.file_upload_complete": [
      "确认上传完成，将文件保存到云盘",
      "Finalize an upload and save the file",
    ],
    "tdrive.search_file": [
      "在指定目录按名称搜索文件或文件夹",
      "Search a folder by file or folder name",
    ],
    "tdrive.search_content": [
      "按标题、正文或图片内容搜索文件",
      "Search files by title, text or image content",
    ],
    "tdrive.dir_list": [
      "查看当前目录的文件和子目录",
      "List files and immediate subfolders",
    ],
    "tdrive.dir_create": ["在指定目录下新建文件夹", "Create a subfolder"],
    "tdrive.file_move": ["将文件或文件夹移到其他目录", "Move a file or folder"],
    "tdrive.file_delete": [
      "永久删除文件或整个文件夹，无法恢复",
      "Permanently delete a file or entire folder",
    ],
    "tdrive.file_upload": [
      "为上传文件申请临时上传地址",
      "Request a temporary upload link",
    ],
    "tdrive.file_download": [
      "为云盘文件生成临时下载链接",
      "Create a temporary file download link",
    ],
  },
);
category(
  "社区发布",
  "Community",
  "查找、编辑、送审和发布社区作品",
  "Find, edit, submit and publish community content",
  {
    community_creation_cancel: [
      "撤回正在审核的作品",
      "Withdraw a submission from review",
    ],
    community_creation_create: [
      "创建作品并送审，通过后公开发布",
      "Submit a creation for public release after review",
    ],
    community_creation_delete: ["删除社区作品", "Delete a community creation"],
    community_creation_edit: [
      "编辑作品，修改后下线并重新送审",
      "Edit a creation and resubmit it for review",
    ],
    community_creation_get: ["查看作品详情", "View creation details"],
    community_creation_mine: [
      "查看我的作品及审核、发布状态",
      "List my creations and publication status",
    ],
    community_creation_preview: ["获取作品预览资源", "Get preview assets"],
    community_creation_relist: [
      "重新上架已通过审核的作品",
      "Relist an approved creation",
    ],
    community_creation_search: [
      "按关键词查找社区作品",
      "Search community creations",
    ],
    community_creation_unpublish: ["下架已发布的作品", "Unpublish a creation"],
    community_upload_token: [
      "申请上传作品资源的临时凭证",
      "Request temporary upload credentials for assets",
    ],
  },
);
category(
  "知识库",
  "Knowledge base",
  "搜索、阅读和下载知识库文档",
  "Find, read and download knowledge base documents",
  {
    library_search: [
      "在已连接的知识库中搜索资料",
      "Search connected knowledge bases",
    ],
    library_read: [
      "阅读知识库中的单篇文档",
      "Read one knowledge base document",
    ],
    library_download: [
      "为一个或多个知识库文件申请临时下载链接",
      "Get temporary download links for selected documents",
    ],
  },
);
category(
  "邮件",
  "Email",
  "搜索、阅读、发送和管理邮件及附件",
  "Search, read, send and manage mail and attachments",
  {
    GetMe: ["查看当前邮箱账号和别名", "View the current mailbox and aliases"],
    ListMessages: ["分页查看邮箱中的邮件列表", "Browse messages in a mailbox"],
    GetMessage: ["阅读单封邮件的正文和详情", "Read a message and its details"],
    SendMessage: [
      "向一个或多个收件人发送新邮件",
      "Send a new email to one or more recipients",
    ],
    ReplyMessage: ["回复已有邮件", "Reply to an email"],
    ForwardMessage: [
      "将邮件转发给其他收件人",
      "Forward an email to new recipients",
    ],
    DeleteMessage: ["将邮件移入垃圾箱", "Move a message to trash"],
    PermanentDeleteMessage: [
      "永久删除垃圾箱中的一封邮件，无法恢复",
      "Permanently delete one trashed message",
    ],
    ClearTrash: [
      "清空垃圾箱，所有已删除邮件将无法恢复",
      "Permanently delete all messages in trash",
    ],
    ListAttachments: [
      "查看邮件的附件列表和文件信息",
      "List attachments and file details",
    ],
    SearchMessages: [
      "按关键词或筛选条件搜索邮件",
      "Search messages by keyword or filter",
    ],
  },
);
category(
  "电子表格",
  "Spreadsheets",
  "读取、编辑表格，计算公式和运行脚本",
  "Read and edit sheets, calculate formulas and run scripts",
  {
    resolve_workbook: [
      "查找工作簿并列出其中的工作表",
      "Find a workbook and list its sheets",
    ],
    get_cell_ranges: ["读取指定区域的单元格内容", "Read selected cell ranges"],
    set_cell_range: [
      "写入单元格内容、公式或格式",
      "Write cell values, formulas or formatting",
    ],
    read_table: [
      "识别表头和数据范围，读取整张表",
      "Detect headers and read table data",
    ],
    run_command: [
      "运行脚本批量操作电子表格，可修改数据",
      "Run a script that can modify spreadsheet data",
    ],
    search_data: [
      "在表格中查找文本并定位单元格",
      "Find text and matching cell addresses",
    ],
    calculate_formula: [
      "试算公式，不修改表格",
      "Evaluate a formula without changing the sheet",
    ],
    fill_formula: [
      "将公式按相对位置批量填入指定区域",
      "Fill a range with relative formulas",
    ],
  },
);
category(
  "微信支付",
  "Weixin Pay",
  "管理专属卡，发起支付、预授权和查询订单",
  "Manage cards, initiate payments and check orders",
  {
    weixinpay_register: [
      "开通、绑定微信支付 AI 专属卡或查看绑定状态",
      "Activate or link an AI payment card, or check its status",
    ],
    weixinpay_feedback: [
      "提交支付或专属卡使用问题反馈",
      "Submit feedback about payments or cards",
    ],
    weixinpay_retry_pay: [
      "重新发起同一订单的支付",
      "Retry a payment for the same order",
    ],
    weixinpay_api_level: [
      "查看可用的微信支付功能和版本",
      "Check supported payment features and version",
    ],
    weixinpay_reorder: [
      "查找已购商品并发起复购",
      "Find past purchases and reorder",
    ],
    weixinpay_pay: ["发起微信支付", "Initiate a Weixin Pay payment"],
    weixinpay_internal_get_open_authorization: [
      "内部接口，用于获取商家授权结果或授权卡片",
      "Internal request for merchant authorization status or card",
    ],
    weixinpay_preauthorize_payment: [
      "发起支付预授权",
      "Request payment preauthorization",
    ],
    weixinpay_query_register: [
      "仅供卡片内部查询绑定结果",
      "Card only · Check card binding status",
    ],
    weixinpay_query_pay: [
      "仅供卡片内部查询支付结果",
      "Card only · Check payment results",
    ],
    weixinpay_confirm_pay: [
      "仅供卡片内部确认并完成付款",
      "Card only · Confirm and settle a payment",
    ],
    weixinpay_pay_progress: [
      "仅供卡片内部查看支付进度",
      "Card only · Track payment progress",
    ],
    weixinpay_confirm_open_authorization: [
      "仅供卡片内部在用户确认后获取授权码",
      "Card only · Retrieve a code after user approval",
    ],
    weixinpay_query_open_authorization: [
      "仅供卡片内部查询授权结果",
      "Card only · Check authorization results",
    ],
    weixinpay_card_state: [
      "仅供卡片内部读取或更新会话状态",
      "Card only · Read or update session state",
    ],
    weixinpay_query_payment_preauthorization: [
      "仅供卡片内部查询支付预授权结果",
      "Card only · Check payment preauthorization",
    ],
  },
);

category(
  "通达信",
  "TongdaXin",
  "查询行情、指标、研报与公告",
  "Market data, indicators, research and notices",
  {
    tdx_present_research_ui: ["展示研究结果", "Show research"],
    tdx_open_data_function_panel: ["打开数据功能面板", "Open the data panel"],
    tdx_add_favorite: ["添加自选标的", "Add to watchlist"],
    tdx_api_data: ["查询金融数据", "Query financial data"],
    tdx_quotes: ["查询证券行情", "Look up quotes"],
    tdx_kline: ["查询历史 K 线", "Get historical candlesticks"],
    tdx_lookup_stock: ["查找证券代码", "Look up securities"],
    tdx_futures_quotes: ["查询期货行情", "Get futures quotes"],
    tdx_futures_deep_info: ["查看期货合约详情", "Get futures details"],
    tdx_security_deep_info: ["查看证券详情", "Get security details"],
    tdx_option_t_quote: ["查看期权行情", "Get options quotes"],
    tdx_screener: ["按条件筛选证券", "Screen securities"],
    tdx_indicator_select: ["按指标筛选证券", "Screen by indicator"],
    tdx_technical_indicator_lookup: [
      "查找技术指标",
      "Find technical indicators",
    ],
    tdx_technical_indicator_query: ["查询技术指标数据", "Get indicator values"],
    tdx_ai_listening: ["查看 AI 盯盘信息", "View AI monitoring"],
    wenda_notice_query: ["搜索公告", "Search notices"],
    wenda_report_query: ["搜索研报", "Search research reports"],
    wenda_news_query: ["搜索财经新闻", "Search financial news"],
    wenda_macro_query: ["查询宏观数据", "Get macro data"],
  },
);

export function connectorInfo(x) {
  if (x.client === "custom") return [x.server, x.description || x.endpoint];
  const en = locale === "en-US";
  const cached =
    x.cached || (x.client === "workbuddy" && x.server.startsWith("cache-"));
  const known = cached && catalog.get(x.tool);
  if (known) return known[en ? 1 : 0];
  const group = cached ? (en ? "Other operations" : "其他操作") : x.server;
  const purpose =
    x.description ||
    (x.tool
      ? en
        ? "No description provided. Check the original app."
        : "来源未提供用途说明，请在原软件核对。"
      : en
        ? "Only the service is listed. No individual operations were declared."
        : "仅登记此服务，来源未列出具体操作。");
  return [group, purpose];
}

// A client can expose distinct servers with the same purpose. Never merge their selections.
export function pluginKey(row) {
  return JSON.stringify([row.client, row.server]);
}

export function groupPlugins(rows) {
  const groups = new Map();
  for (const row of rows) {
    const key = pluginKey(row);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  const lang = locale === "en-US" ? 1 : 0;
  return Array.from(groups, ([key, entries]) => {
    const first = entries[0];
    const cached =
      first.cached ||
      (first.client === "workbuddy" && first.server.startsWith("cache-"));
    const profile = cached && catalog.get(first.tool)?.[2];
    const known =
      profile &&
      entries.every((x) => catalog.get(x.tool)?.[2]?.key === profile.key);
    const named = entries.filter((x) => x.tool);
    const name = known
      ? profile.names[lang]
      : cached
        ? first.tool
        : first.server;
    const summary = known
      ? profile.summaries[lang]
      : named.length > 1
        ? named
            .slice(0, 3)
            .map((x) => x.tool)
            .join(" · ") + (named.length > 3 ? " …" : "")
        : connectorInfo(first)[1];
    return { key, name, summary, icon: known && profile.key, entries, cached };
  });
}
