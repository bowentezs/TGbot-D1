// --- 辅助函数 (D1 数据库抽象层) ---

/**
 * [D1 Abstraction] 获取全局配置 (config table)
 */
async function dbConfigGet(key, env) {
    const row = await env.TG_BOT_DB.prepare("SELECT value FROM config WHERE key = ?").bind(key).first();
    return row ? row.value : null;
  }
  
  /**
  * [D1 Abstraction] 设置/更新全局配置 (config table)
  */
  async function dbConfigPut(key, value, env) {
    // INSERT OR REPLACE 确保如果键已存在则更新，否则插入
    await env.TG_BOT_DB.prepare("INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)").bind(key, value).run();
  }
  
  /**
  * [D1 Abstraction] 确保用户在 users 表中存在，并返回其数据。
  * 如果用户不存在，则创建默认记录。
  */
  async function dbUserGetOrCreate(userId, env) {
    let user = await env.TG_BOT_DB.prepare("SELECT * FROM users WHERE user_id = ?").bind(userId).first();
  
    if (!user) {
        // [⭐️ 修改] 插入默认记录 (包含 is_muted)
        await env.TG_BOT_DB.prepare(
            "INSERT INTO users (user_id, user_state, is_blocked, is_muted, block_count) VALUES (?, 'new', 0, 0, 0)"
        ).bind(userId).run();
        // 重新查询以获取完整的默认记录
        user = await env.TG_BOT_DB.prepare("SELECT * FROM users WHERE user_id = ?").bind(userId).first();
    }
    
    // 将 is_blocked 和 is_muted 转换为布尔值，并解析 JSON 字段
    if (user) {
        user.is_blocked = user.is_blocked === 1;
        user.is_muted = user.is_muted === 1; // [⭐️ 新增]
        user.user_info = user.user_info_json ? JSON.parse(user.user_info_json) : null;
    }
    return user;
  }
  
  /**
  * [D1 Abstraction] 更新 users 表中的一个或多个字段
  * data 应该是一个包含要更新字段的对象 { topic_id: '...', user_state: '...' }
  */
  async function dbUserUpdate(userId, data, env) {
    // 确保 user_info_json 是 JSON 字符串
    if (data.user_info) {
        data.user_info_json = JSON.stringify(data.user_info);
        delete data.user_info; // 移除原始对象以避免与 SQL 冲突
    }
    
    // 构造 SQL 语句
    const fields = Object.keys(data).map(key => {
        // [⭐️ 修改] 特殊处理 is_blocked 和 is_muted (布尔值)
        if ((key === 'is_blocked' || key === 'is_muted') && typeof data[key] === 'boolean') {
             return `${key} = ?`; // D1 存储 0/1
        }
        return `${key} = ?`;
    }).join(', ');
    
    // 构造值数组
    const values = Object.keys(data).map(key => {
         if ((key === 'is_blocked' || key === 'is_muted') && typeof data[key] === 'boolean') {
             return data[key] ? 1 : 0;
         }
         return data[key];
    });
    
    await env.TG_BOT_DB.prepare(`UPDATE users SET ${fields} WHERE user_id = ?`).bind(...values, userId).run();
  }
  
  /**
  * [D1 Abstraction] 根据 topic_id 查找 user_id
  */
  async function dbTopicUserGet(topicId, env) {
    const row = await env.TG_BOT_DB.prepare("SELECT user_id FROM users WHERE topic_id = ?").bind(topicId).first();
    return row ? row.user_id : null;
  }
  
  /**
  * [D1 Abstraction] 存入消息数据 (messages table)
  * 用于已编辑消息跟踪。
  */
  async function dbMessageDataPut(userId, messageId, data, env) {
    // data 包含 { text, date }
    await env.TG_BOT_DB.prepare(
        "INSERT OR REPLACE INTO messages (user_id, message_id, text, date) VALUES (?, ?, ?, ?)"
    ).bind(userId, messageId, data.text, data.date).run();
  }
  
  /**
  * [D1 Abstraction] 获取消息数据 (messages table)
  * 用于已编辑消息跟踪。
  */
  async function dbMessageDataGet(userId, messageId, env) {
    const row = await env.TG_BOT_DB.prepare(
        "SELECT text, date FROM messages WHERE user_id = ? AND message_id = ?"
    ).bind(userId, messageId).first();
    return row || null;
  }

  /**
  * [D1 Abstraction] 删除单条消息内容缓存 (messages table)
  */
  async function dbMessageDataDelete(userId, messageId, env) {
    await env.TG_BOT_DB.prepare(
        "DELETE FROM messages WHERE user_id = ? AND message_id = ?"
    ).bind(userId.toString(), messageId.toString()).run();
  }

  /**
  * [D1 Abstraction] 保存双向消息 ID 映射 (message_map table)
  * 用于管理员与用户双方消息的双向撤回、批量清空与原地编辑同步。
  */
  async function dbMessageMapPut(adminMsgId, userId, userMsgId, topicId, direction, contentType, createdAt, env) {
    if (!adminMsgId || !userId || !userMsgId || !topicId) return;
    await env.TG_BOT_DB.prepare(
        "INSERT OR REPLACE INTO message_map (admin_msg_id, user_id, user_msg_id, topic_id, direction, content_type, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
    ).bind(
        adminMsgId.toString(),
        userId.toString(),
        userMsgId.toString(),
        topicId.toString(),
        direction,
        contentType || 'other',
        createdAt || Math.floor(Date.now() / 1000)
    ).run();
  }

  /**
  * [D1 Abstraction] 根据管理群消息 ID 查询双向映射
  */
  async function dbMessageMapGetByAdminMsgId(adminMsgId, env) {
    const row = await env.TG_BOT_DB.prepare(
        "SELECT * FROM message_map WHERE admin_msg_id = ?"
    ).bind(adminMsgId.toString()).first();
    return row || null;
  }

  /**
  * [D1 Abstraction] 删除单条双向映射记录
  */
  async function dbMessageMapDeleteByAdminMsgId(adminMsgId, env) {
    await env.TG_BOT_DB.prepare(
        "DELETE FROM message_map WHERE admin_msg_id = ?"
    ).bind(adminMsgId.toString()).run();
  }

  /**
  * [D1 Abstraction] 查询指定话题下的双向消息映射列表（按时间倒序）
  */
  async function dbMessageMapListByTopic(topicId, limit, env) {
    const safeLimit = Math.max(1, Math.min(parseInt(limit, 10) || 500, 500));
    const res = await env.TG_BOT_DB.prepare(
        "SELECT * FROM message_map WHERE topic_id = ? ORDER BY created_at DESC, CAST(admin_msg_id AS INTEGER) DESC LIMIT ?"
    ).bind(topicId.toString(), safeLimit).all();
    return (res && Array.isArray(res.results)) ? res.results : [];
  }

  /**
  * [D1 Abstraction] 按 admin_msg_id 批量删除双向映射记录
  */
  async function dbMessageMapDeleteBatch(adminMsgIds, env) {
    if (!adminMsgIds || adminMsgIds.length === 0) return;
    const chunkSize = 80;
    for (let i = 0; i < adminMsgIds.length; i += chunkSize) {
        const chunk = adminMsgIds.slice(i, i + chunkSize).map(id => id.toString());
        const placeholders = chunk.map(() => '?').join(',');
        await env.TG_BOT_DB.prepare(
            `DELETE FROM message_map WHERE admin_msg_id IN (${placeholders})`
        ).bind(...chunk).run();
    }
  }
  
  /**
  * [D1 Abstraction] 清除管理员编辑状态
  */
  async function dbAdminStateDelete(userId, env) {
    await env.TG_BOT_DB.prepare("DELETE FROM config WHERE key = ?").bind(`admin_state:${userId}`).run();
  }
  
  /**
  * [D1 Abstraction] 获取管理员编辑状态
  */
  async function dbAdminStateGet(userId, env) {
    const stateJson = await dbConfigGet(`admin_state:${userId}`, env);
    return stateJson || null;
  }
  
  /**
  * [D1 Abstraction] 设置管理员编辑状态
  */
  async function dbAdminStatePut(userId, stateJson, env) {
    await dbConfigPut(`admin_state:${userId}`, stateJson, env);
  }
  
/**
* [D1 Abstraction] D1 数据库迁移/初始化函数
* 确保所需的表存在。使用 Isolate 级内存标记避免每次请求重复 DDL。
*/
let dbMigrated = false;

async function dbMigrate(env) {
    if (dbMigrated) return;
    // 确保 D1 绑定存在
    if (!env.TG_BOT_DB) {
        throw new Error("D1 database binding 'TG_BOT_DB' is missing.");
    }
    
    // config 表
    const configTableQuery = `
        CREATE TABLE IF NOT EXISTS config (
            key TEXT PRIMARY KEY,
            value TEXT
        );
    `;
  
    // users 表 (存储用户状态、话题ID、屏蔽状态和用户信息)
    // [⭐️ 改动] 增加了 info_card_message_id 字段
    const usersTableQuery = `
        CREATE TABLE IF NOT EXISTS users (
            user_id TEXT PRIMARY KEY NOT NULL,
            user_state TEXT NOT NULL DEFAULT 'new',
            is_blocked INTEGER NOT NULL DEFAULT 0,
            is_muted INTEGER NOT NULL DEFAULT 0,
            block_count INTEGER NOT NULL DEFAULT 0,
            topic_id TEXT,
            info_card_message_id TEXT, 
            user_info_json TEXT 
        );
    `;
    
    // messages 表 (存储消息内容用于处理已编辑消息)
    const messagesTableQuery = `
        CREATE TABLE IF NOT EXISTS messages (
            user_id TEXT NOT NULL,
            message_id TEXT NOT NULL,
            text TEXT,
            date INTEGER,
            PRIMARY KEY (user_id, message_id)
        );
    `;

    // message_map 表 (存储管理群消息 ID 与用户私聊消息 ID 的双向映射)
    const messageMapTableQuery = `
        CREATE TABLE IF NOT EXISTS message_map (
            admin_msg_id TEXT PRIMARY KEY NOT NULL,
            user_id TEXT NOT NULL,
            user_msg_id TEXT NOT NULL,
            topic_id TEXT NOT NULL,
            direction TEXT NOT NULL,
            content_type TEXT DEFAULT 'other',
            created_at INTEGER NOT NULL
        );
    `;

    const messageMapIdxUser = `
        CREATE INDEX IF NOT EXISTS idx_message_map_user_msg ON message_map(user_id, user_msg_id);
    `;

    const messageMapIdxTopic = `
        CREATE INDEX IF NOT EXISTS idx_message_map_topic ON message_map(topic_id, created_at);
    `;
  
    // 按批次执行所有创建表的语句
    try {
        await env.TG_BOT_DB.batch([
            env.TG_BOT_DB.prepare(configTableQuery),
            env.TG_BOT_DB.prepare(usersTableQuery),
            env.TG_BOT_DB.prepare(messagesTableQuery),
            env.TG_BOT_DB.prepare(messageMapTableQuery),
            env.TG_BOT_DB.prepare(messageMapIdxUser),
            env.TG_BOT_DB.prepare(messageMapIdxTopic),
        ]);
        
        // [⭐️ 改动] 自动迁移：尝试为旧表添加字段 (is_muted, info_card_message_id)
        // 这样你的旧数据不会丢失，也能用新功能
        const addColumns = [
            "ALTER TABLE users ADD COLUMN is_muted INTEGER DEFAULT 0",
            "ALTER TABLE users ADD COLUMN info_card_message_id TEXT",
            "ALTER TABLE users ADD COLUMN block_log_message_id TEXT",
            "ALTER TABLE users ADD COLUMN profile_log_message_id TEXT" // <--- 新增这一行
        ];
  
        for (const query of addColumns) {
            try {
                await env.TG_BOT_DB.prepare(query).run();
            } catch (e) {
                // 如果字段已存在会报错，忽略即可
            }
        }

        dbMigrated = true;
    } catch (e) {
        console.error("D1 Migration Failed:", e);
        throw new Error(`D1 Initialization Failed: ${e.message}`);
    }
  }
  
  
  // --- 辅助函数 ---
  
  function escapeHtml(text) {
  if (!text) return '';
  // Cloudflare Worker 不支持 String.prototype.replaceAll, 使用全局替换
  return text.toString()
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }
  
  /**
  * [新增] 格式化 Unix 时间戳为本地时间字符串
  */
  function formatTimestamp(timestamp) {
    if (!timestamp) return '时间未知';
    // Telegram timestamps are in seconds
    return new Date(timestamp * 1000).toLocaleString('zh-CN', {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false
    });
  }
  
  function getUserInfo(user, initialTimestamp = null) {
    const userId = user.id.toString();
    const rawName = (user.first_name || "") + (user.last_name ? ` ${user.last_name}` : "");
    const rawUsername = user.username ? `@${user.username}` : "无";
    
    const safeName = escapeHtml(rawName);
    const safeUsername = escapeHtml(rawUsername);
    const safeUserId = escapeHtml(userId);
  
    const topicName = `${rawName.trim()} | ${userId}`.substring(0, 128);
  
    const timestamp = initialTimestamp ? new Date(initialTimestamp * 1000).toLocaleString('zh-CN') : new Date().toLocaleString('zh-CN');
    
    // 还原为原始代码，不再尝试将文本设为链接
    const infoCard = `
  <b>👤 用户资料卡</b>
  • 用户名: <code>${safeUsername}</code>
  • ID: <code>${safeUserId}</code>
    `.trim();
  
    return { userId, name: rawName, username: rawUsername, topicName, infoCard };
  }
  
/**
* [⭐️ 修改] 生成用户资料卡下方的操作按钮（屏蔽/解禁/置顶/静音）
*/
function getInfoCardButtons(userId, isBlocked, isMuted) {
    const blockAction = isBlocked ? "unblock" : "block";
    const blockText = isBlocked ? "✅ 解除屏蔽" : "🚫 屏蔽此人";
    
    // [⭐️ 新增] 静音按钮逻辑
    const muteAction = isMuted ? "unmute" : "mute";
    const muteText = isMuted ? "🔔 解除静音" : "🔕 静音通知";

    return {
        inline_keyboard: [
            [{ // Row 1: Block + Mute (并排)
                text: blockText,
                callback_data: `${blockAction}:${userId}`
            }, {
                text: muteText,
                callback_data: `${muteAction}:${userId}`
            }],
            [{ // Row 2: View Profile Button
                text: "👤 查看用户资料",
                url: `tg://user?id=${userId}` 
            }],
            [{ // Row 3: Pin Button
                text: "📌 置顶此消息",
                callback_data: `pin_card:${userId}` 
            }]
        ]
    };
}
  
/**
 * [新增] 确保存在一个用于汇总用户资料卡的话题
 */
async function ensureLogTopicExists(env) {
  const logTopicKey = 'user_profile_log_topic_id';
  // 1. 尝试从配置中获取已存在的汇总话题 ID
  let logTopicId = await dbConfigGet(logTopicKey, env);

  // 2. 如果没有，创建一个新的
  if (!logTopicId) {
      try {
          const topic = await telegramApi(env.BOT_TOKEN, "createForumTopic", {
              chat_id: env.ADMIN_GROUP_ID,
              name: "📋 用户资料卡汇总 (User Logs)",
              icon_custom_emoji_id: null // 可选：设置图标
          });
          logTopicId = topic.message_thread_id.toString();
          // 保存到 D1 配置中，避免重复创建
          await dbConfigPut(logTopicKey, logTopicId, env);
      } catch (e) {
          console.error("创建汇总话题失败:", e);
          return null; // 创建失败返回 null
      }
  }
  return logTopicId;
}

/**
 * [⭐️ 新增] 确保存在一个用于管理屏蔽/静音用户的专用话题
 * 用于统计和操作屏蔽/静音名单。
 */
async function ensureBlockLogTopicExists(env) {
    const logTopicKey = 'user_block_log_topic_id';
    let logTopicId = await dbConfigGet(logTopicKey, env);
  
    if (!logTopicId) {
        try {
            const topic = await telegramApi(env.BOT_TOKEN, "createForumTopic", {
                chat_id: env.ADMIN_GROUP_ID,
                name: "🚫 屏蔽与静音名单 (Block/Mute Log)",
                icon_custom_emoji_id: null 
            });
            logTopicId = topic.message_thread_id.toString();
            await dbConfigPut(logTopicKey, logTopicId, env);
        } catch (e) {
            console.error("创建屏蔽名单话题失败:", e);
            return null; 
        }
    }
    return logTopicId;
}
  
  /**
  * 优先从 D1 获取配置，其次从环境变量获取，最后使用默认值。
  */
  async function getConfig(key, env, defaultValue) {
    const configValue = await dbConfigGet(key, env);
    
    // 如果 D1 中有配置，直接返回 D1 的值
    if (configValue !== null) {
        return configValue;
    }
    
    // 如果 D1 中没有，检查环境变量（作为后备或兼容性）
    const envKey = key.toUpperCase()
                      .replace('WELCOME_MSG', 'WELCOME_MESSAGE')
                      .replace('VERIF_Q', 'VERIFICATION_QUESTION')
                      .replace('VERIF_A', 'VERIFICATION_ANSWER')
                      .replace(/_FORWARDING/g, '_FORWARDING');
    
    const envValue = env[envKey];
    if (envValue !== undefined && envValue !== null) {
        return envValue;
    }
    
    // 都没有，返回代码默认值
    return defaultValue;
  }
  
  /**
  * 检查用户是否是主管理员 (来自 ADMIN_IDS 环境变量)
  */
  function isPrimaryAdmin(userId, env) {
    if (!env.ADMIN_IDS) return false;
    // 确保 ADMIN_IDS 是逗号分隔的字符串
    const adminIds = env.ADMIN_IDS.split(',').map(id => id.trim());
    return adminIds.includes(userId.toString());
  }
  
  
  /**
  * [新增] 获取授权协管员 ID 列表
  */
  async function getAuthorizedAdmins(env) {
    const jsonString = await getConfig('authorized_admins', env, '[]');
    try {
        const adminList = JSON.parse(jsonString);
        // 确保列表是有效的数组，并且所有元素都被修剪并转换为字符串
        return Array.isArray(adminList) ? adminList.map(id => id.toString().trim()).filter(id => id !== "") : [];
    } catch (e) {
        console.error("Failed to parse authorized_admins from D1:", e);
        return [];
    }
  }
  
  /**
  * 检查用户是否是任意管理员 (主管理员或授权协管员)
  */
  async function isAdminUser(userId, env) {
    // 1. 检查是否是主管理员 (ADMIN_IDS 环境变量)
    if (isPrimaryAdmin(userId, env)) {
        return true;
    }
  
    // 2. 检查是否是授权协管员 (D1 配置)
    const authorizedAdmins = await getAuthorizedAdmins(env);
    return authorizedAdmins.includes(userId.toString());
  }
  
  
  // --- 规则管理重构区域 ---
  
  /**
  * 获取自动回复规则列表（从 JSON 字符串解析为数组）
  * 结构：[{ keywords: "a|b", response: "reply", id: timestamp }, ...]
  */
  async function getAutoReplyRules(env) {
    // 尝试从 D1 获取配置，默认值是空数组的 JSON 字符串
    const jsonString = await getConfig('keyword_responses', env, '[]');
    try {
        const rules = JSON.parse(jsonString);
        return Array.isArray(rules) ? rules : [];
    } catch (e) {
        console.error("Failed to parse keyword_responses from D1:", e);
        return [];
    }
  }
  
  /**
  * 获取屏蔽关键词列表（从 JSON 字符串解析为数组）
  * 结构：["keyword1|keyword2", "keyword3", ...]
  */
  async function getBlockKeywords(env) {
    // 尝试从 D1 获取配置，默认值是空数组的 JSON 字符串
    const jsonString = await getConfig('block_keywords', env, '[]');
    try {
        const keywords = JSON.parse(jsonString);
        return Array.isArray(keywords) ? keywords : [];
    } catch (e) {
        console.error("Failed to parse block_keywords from D1:", e);
        return [];
    }
  }
  
  
  // --- API 客户端 ---
  
  async function telegramApi(token, methodName, params = {}) {
    const url = `https://api.telegram.org/bot${token}/${methodName}`;
    const response = await fetch(url, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
        },
        body: JSON.stringify(params),
    });
  
    let data;
    try {
        data = await response.json();
    } catch (e) {
        console.error(`Telegram API ${methodName} 返回非 JSON 响应`);
        throw new Error(`Telegram API ${methodName} returned non-JSON response`);
    }
  
    if (!data.ok) {
        // 捕获 API 错误，用于话题不存在等场景
        // console.error(`Telegram API error (${methodName}): ${data.description}. Params: ${JSON.stringify(params)}`);
        throw new Error(`${methodName} failed: ${data.description || JSON.stringify(data)}`);
    }
  
    return data.result;
  }
  
  
  // --- 核心更新处理函数 ---
  
  export default {
  async fetch(request, env, ctx) {
      // 关键修正：在处理任何请求之前，先运行数据库迁移，确保表结构存在。
      try {
            await dbMigrate(env);
      } catch (e) {
            // 如果迁移失败，直接返回错误，防止后续 D1 调用失败
            return new Response(`D1 Database Initialization Error: ${e.message}`, { status: 500 });
      }
  
      if (request.method === "POST") {
          try {
              const update = await request.json();
              // 使用 ctx.waitUntil 确保异步处理不会被 Worker 提前终止
              ctx.waitUntil(handleUpdate(update, env)); 
          } catch (e) {
              console.error("处理更新时出错:", e);
          }
      }
      return new Response("OK");
  },
  };
  
  async function handleUpdate(update, env) {
    const adminGroupIdStr = env.ADMIN_GROUP_ID ? env.ADMIN_GROUP_ID.toString() : "";
    if (update.message) {
        if (update.message.chat.type === "private") {
            await handlePrivateMessage(update.message, env);
        }
        else if (adminGroupIdStr && update.message.chat.id.toString() === adminGroupIdStr) {
            await handleAdminReply(update.message, env);
        }
    } else if (update.edited_message) {
        if (update.edited_message.chat.type === "private") {
            await handleRelayEditedMessage(update.edited_message, env);
        }
        // --- 修复点：添加管理员编辑消息的路由 ---
        else if (adminGroupIdStr && update.edited_message.chat.id.toString() === adminGroupIdStr) {
            await handleAdminEditedReply(update.edited_message, env);
        }
        // --- 修复点结束 ---
    } else if (update.message_reaction) {
        // --- [新增] 监听管理群消息表情回应，支持一键双向删除 ---
        await handleMessageReaction(update.message_reaction, env);
    } else if (update.callback_query) {
        await handleCallbackQuery(update.callback_query, env);
    } 
  }

  // --- [新增] 双向消息删除 / 批量清空 / Reaction 撤回核心模块 ---

  const DEFAULT_DELETE_REACTIONS = "👎,💩";

  function detectMessageContentType(message) {
    if (!message) return 'other';
    if (message.text) return 'text';
    if (message.photo || message.video || message.document || message.audio || message.voice || message.animation) {
        return message.caption ? 'caption' : 'media';
    }
    return 'other';
  }

  async function getDeleteTriggerEmojis(env) {
    const raw = await getConfig('delete_reaction_emojis', env, DEFAULT_DELETE_REACTIONS);
    if (!raw || typeof raw !== 'string') return ["👎", "💩"];
    const list = raw
        .split(/[,，\s]+/)
        .map(s => s.trim())
        .filter(Boolean);
    return list.length > 0 ? list : ["👎", "💩"];
  }

  function isDeleteCommand(text) {
    if (!text) return false;
    const trimmed = text.trim();
    return /^(\/del(?:ete)?(?:@\w+)?|\.d|\/撤回)$/i.test(trimmed);
  }

  function parseClearCommand(text) {
    if (!text) return null;
    const trimmed = text.trim();
    const match = trimmed.match(/^\/(?:clear|清空)(?:@\w+)?(?:\s+(\d+))?$/i);
    if (!match) return null;
    if (!match[1]) {
        return { limit: 500, isAll: true };
    }
    const num = parseInt(match[1], 10);
    if (!Number.isFinite(num) || num <= 0) {
        return { limit: 0, isAll: false, invalid: true };
    }
    return { limit: Math.min(num, 500), isAll: false };
  }

  function extractEmojiReactions(reactionList) {
    if (!Array.isArray(reactionList)) return [];
    return reactionList
        .filter(item => item && item.type === 'emoji' && item.emoji)
        .map(item => item.emoji);
  }

  /**
   * 尝试安全删除单条消息，返回 { ok, error }
   */
  async function safeDeleteMessage(chatId, messageId, env) {
    try {
        await telegramApi(env.BOT_TOKEN, "deleteMessage", {
            chat_id: chatId,
            message_id: Number(messageId),
        });
        return { ok: true, error: null };
    } catch (e) {
        const msg = e?.message || String(e);
        // 消息本就不存在视为已删除
        if (msg.includes("message to delete not found")) {
            return { ok: true, error: null };
        }
        return { ok: false, error: msg };
    }
  }

  /**
   * 按每批最多 100 条调用 Telegram deleteMessages，降低 Workers 子请求消耗
   */
  async function safeDeleteMessagesBatch(chatId, messageIds, env) {
    const validIds = [...new Set(
        (messageIds || [])
            .map(id => Number(id))
            .filter(id => Number.isInteger(id) && id > 0)
    )];
    let batchesSucceeded = 0;
    let lastError = null;
    const batchSize = 100;

    for (let i = 0; i < validIds.length; i += batchSize) {
        const chunk = validIds.slice(i, i + batchSize);
        try {
            await telegramApi(env.BOT_TOKEN, "deleteMessages", {
                chat_id: chatId,
                message_ids: chunk,
            });
            batchesSucceeded += 1;
        } catch (e) {
            lastError = e?.message || String(e);
            console.warn(`deleteMessages batch failed for chat ${chatId}:`, lastError);
        }
    }
    return { total: validIds.length, batchesSucceeded, lastError };
  }

  /**
   * 核心执行器：根据管理群消息 ID 执行双方同步删除（用户发来 / 管理员发出均支持）
   */
  async function executeDualDeleteByAdminMsgId(targetAdminMsgId, env, options = {}) {
    const adminGroupIdStr = env.ADMIN_GROUP_ID.toString();
    const expectedTopicId = options.expectedTopicId ? options.expectedTopicId.toString() : null;
    const mapRow = await dbMessageMapGetByAdminMsgId(targetAdminMsgId, env);

    // 1. 无映射记录（例如旧消息、资料卡或系统提示）
    if (!mapRow) {
        if (expectedTopicId) {
            const targetUserId = options.userId || await dbTopicUserGet(expectedTopicId, env);
            if (targetUserId) {
                const user = await dbUserGetOrCreate(targetUserId, env);
                if (user && user.info_card_message_id === targetAdminMsgId.toString()) {
                    await telegramApi(env.BOT_TOKEN, "sendMessage", {
                        chat_id: adminGroupIdStr,
                        message_thread_id: expectedTopicId,
                        text: "⚠️ 用户资料卡受保护，无法通过双向撤回指令删除。",
                    }).catch(() => {});
                    return { ok: false, reason: 'protected_info_card' };
                }
            }
        }
        // 仅在主动发送 /del 指令时反馈提示；Reaction 误点非映射消息（如资料卡/通知）时静默忽略
        if (options.notifyIfUnmapped && expectedTopicId) {
            await telegramApi(env.BOT_TOKEN, "sendMessage", {
                chat_id: adminGroupIdStr,
                message_thread_id: expectedTopicId,
                text: "ℹ️ 该消息未记录双向映射（可能是升级前发送的历史消息或系统提示），无法同步删除对方侧。",
            }).catch(() => {});
        }
        return { ok: false, reason: 'not_mapped' };
    }

    // 2. 防跨话题误删校验
    if (expectedTopicId && mapRow.topic_id.toString() !== expectedTopicId) {
        return { ok: false, reason: 'topic_mismatch' };
    }

    const notifyTopicId = expectedTopicId || mapRow.topic_id.toString();

    // 3. 删除对方私聊窗口中的对应消息
    const userDelRes = await safeDeleteMessage(mapRow.user_id, mapRow.user_msg_id, env);
    let fallbackEdited = false;

    // 4. 若超过 48 小时导致无法删除管理员发出的消息，降级为原地改写为「已撤回」
    if (!userDelRes.ok && mapRow.direction === 'out') {
        try {
            if (mapRow.content_type === 'text') {
                await telegramApi(env.BOT_TOKEN, "editMessageText", {
                    chat_id: mapRow.user_id,
                    message_id: Number(mapRow.user_msg_id),
                    text: "<i>（该消息已撤回）</i>",
                    parse_mode: "HTML",
                });
                fallbackEdited = true;
            } else if (mapRow.content_type === 'caption') {
                await telegramApi(env.BOT_TOKEN, "editMessageCaption", {
                    chat_id: mapRow.user_id,
                    message_id: Number(mapRow.user_msg_id),
                    caption: "<i>（该消息已撤回）</i>",
                    parse_mode: "HTML",
                });
                fallbackEdited = true;
            }
        } catch (editErr) {
            console.warn("48h fallback edit failed:", editErr?.message || editErr);
        }
    }

    // 5. 删除管理群话题里的原消息
    const adminDelRes = await safeDeleteMessage(adminGroupIdStr, targetAdminMsgId, env);

    // 6. 清理 D1 映射表与内容缓存
    await dbMessageMapDeleteByAdminMsgId(targetAdminMsgId, env);
    const trackedMsgId = mapRow.direction === 'in' ? mapRow.user_msg_id : mapRow.admin_msg_id;
    await dbMessageDataDelete(mapRow.user_id, trackedMsgId, env).catch(() => {});

    // 7. 结果反馈：双端成功则静默无痕；若对方侧未彻底删除则给出简短提醒
    if (!userDelRes.ok) {
        const tip = fallbackEdited
            ? "⚠️ 对方侧消息可能超过 48 小时无法直接删除，已将对方消息内容替换为「已撤回」，并清理了管理群原消息。"
            : `⚠️ 已删除管理群消息，但对方侧未能删除（通常因超过 Telegram 48 小时限制）：${escapeHtml(userDelRes.error || '未知错误')}`;
        await telegramApi(env.BOT_TOKEN, "sendMessage", {
            chat_id: adminGroupIdStr,
            message_thread_id: notifyTopicId,
            text: tip,
            parse_mode: "HTML",
        }).catch(() => {});
    } else if (!adminDelRes.ok) {
        await telegramApi(env.BOT_TOKEN, "sendMessage", {
            chat_id: adminGroupIdStr,
            message_thread_id: notifyTopicId,
            text: `⚠️ 已删除对方私聊消息，但管理群原消息删除失败（请确认机器人拥有「删除消息」管理员权限）：${escapeHtml(adminDelRes.error || '')}`,
            parse_mode: "HTML",
        }).catch(() => {});
    }

    return { ok: userDelRes.ok && adminDelRes.ok, userDelRes, adminDelRes, fallbackEdited };
  }

  /**
   * 处理管理群话题中的 /del 回复撤回指令
   */
  async function handleAdminDeleteCommand(message, topicId, userId, env) {
    const adminGroupIdStr = env.ADMIN_GROUP_ID.toString();
    // 立即删除主人的 /del 指令消息，保持界面干净
    await safeDeleteMessage(adminGroupIdStr, message.message_id, env);

    // 话题群组中普通发言也会携带指向 topic 根消息的 reply_to_message，需排除
    const isActualReply = message.reply_to_message
        && message.reply_to_message.message_id
        && message.reply_to_message.message_id.toString() !== topicId.toString()
        && !message.reply_to_message.forum_topic_created;

    if (!isActualReply) {
        await telegramApi(env.BOT_TOKEN, "sendMessage", {
            chat_id: adminGroupIdStr,
            message_thread_id: topicId,
            text: "ℹ️ 用法：请<b>回复</b>要撤回的消息并发送 <code>/del</code>（或直接给目标消息点指定表情回应）。",
            parse_mode: "HTML",
        }).catch(() => {});
        return;
    }

    const targetAdminMsgId = message.reply_to_message.message_id.toString();
    await executeDualDeleteByAdminMsgId(targetAdminMsgId, env, {
        expectedTopicId: topicId,
        userId,
        notifyIfUnmapped: true,
    });
  }

  /**
   * 处理管理群话题中的 /clear [数量] 双向清空指令
   */
  async function handleAdminClearCommand(message, topicId, userId, clearSpec, env) {
    const adminGroupIdStr = env.ADMIN_GROUP_ID.toString();
    await safeDeleteMessage(adminGroupIdStr, message.message_id, env);

    if (clearSpec.invalid) {
        await telegramApi(env.BOT_TOKEN, "sendMessage", {
            chat_id: adminGroupIdStr,
            message_thread_id: topicId,
            text: "⚠️ 数量参数无效，请使用 <code>/clear</code>（清空全部已记录消息）或 <code>/clear 20</code>（清空最近 20 条，单次最多 500 条）。",
            parse_mode: "HTML",
        }).catch(() => {});
        return;
    }

    const rows = await dbMessageMapListByTopic(topicId, clearSpec.limit, env);
    if (!rows || rows.length === 0) {
        await telegramApi(env.BOT_TOKEN, "sendMessage", {
            chat_id: adminGroupIdStr,
            message_thread_id: topicId,
            text: "ℹ️ 当前话题下暂无可双向清空的已记录消息。",
        }).catch(() => {});
        return;
    }

    const user = await dbUserGetOrCreate(userId, env);
    const protectedInfoCardId = user && user.info_card_message_id ? user.info_card_message_id.toString() : null;
    const targetRows = rows.filter(r => r.admin_msg_id.toString() !== protectedInfoCardId);

    if (targetRows.length === 0) {
        return;
    }

    const userMsgIds = targetRows.map(r => Number(r.user_msg_id));
    const adminMsgIds = targetRows.map(r => Number(r.admin_msg_id));

    await Promise.all([
        safeDeleteMessagesBatch(userId, userMsgIds, env),
        safeDeleteMessagesBatch(adminGroupIdStr, adminMsgIds, env),
    ]);

    await dbMessageMapDeleteBatch(targetRows.map(r => r.admin_msg_id), env);

    const scopeDesc = clearSpec.isAll ? `已记录的 ${targetRows.length} 条` : `最近 ${targetRows.length} 条`;
    await telegramApi(env.BOT_TOKEN, "sendMessage", {
        chat_id: adminGroupIdStr,
        message_thread_id: topicId,
        text: `🧹 已执行双向清空：处理 <b>${scopeDesc}</b> 双方消息。\n<i>（注：超过 48 小时的消息受 Telegram 限制会被自动跳过。）</i>`,
        parse_mode: "HTML",
    }).catch(() => {});
  }

  /**
   * 处理管理群中的消息表情回应 (message_reaction)，实现一键双向删除
   */
  async function handleMessageReaction(reactionUpdate, env) {
    if (!reactionUpdate || !reactionUpdate.chat || !reactionUpdate.message_id) return;
    if (!env.ADMIN_GROUP_ID || reactionUpdate.chat.id.toString() !== env.ADMIN_GROUP_ID.toString()) return;
    if (!reactionUpdate.user || reactionUpdate.user.is_bot) return;

    const senderId = reactionUpdate.user.id.toString();
    const isAuthorizedAdmin = await isAdminUser(senderId, env);
    if (!isAuthorizedAdmin) return;

    const reactionDeleteEnabled = (await getConfig('enable_reaction_delete', env, 'true')).toLowerCase() === 'true';
    if (!reactionDeleteEnabled) return;

    const triggerEmojis = await getDeleteTriggerEmojis(env);
    const oldEmojis = extractEmojiReactions(reactionUpdate.old_reaction);
    const newEmojis = extractEmojiReactions(reactionUpdate.new_reaction);

    // 仅在新增触发表情时执行，避免取消表情时误触发
    const addedTrigger = newEmojis.some(e => triggerEmojis.includes(e) && !oldEmojis.includes(e));
    if (!addedTrigger) return;

    await executeDualDeleteByAdminMsgId(reactionUpdate.message_id.toString(), env, {
        notifyIfUnmapped: false,
    });
  }

  /**
   * 一键刷新 Webhook，显式订阅 message_reaction 等更新类型
   */
  async function syncWebhookAllowedUpdates(env) {
    const info = await telegramApi(env.BOT_TOKEN, "getWebhookInfo", {});
    if (!info || !info.url) {
        throw new Error("当前未检测到已设置的 Webhook URL，请先手动执行一次 setWebhook。");
    }
    const params = {
        url: info.url,
        allowed_updates: ["message", "edited_message", "callback_query", "message_reaction"],
    };
    if (env.WEBHOOK_SECRET) {
        params.secret_token = env.WEBHOOK_SECRET;
    }
    await telegramApi(env.BOT_TOKEN, "setWebhook", params);
    return info.url;
  }
  
  async function handlePrivateMessage(message, env) {
    const chatId = message.chat.id.toString();
    const text = message.text || "";
    const userId = chatId;
  
    // 检查是否是主管理员 (只有主管理员能访问配置菜单)
    const isPrimary = isPrimaryAdmin(userId, env);
    // 检查是否是任意管理员 (主管理员或授权协管员)
    const isAdmin = await isAdminUser(userId, env);
    
    // 1. 检查 /start 或 /help 命令
    if (text === "/start" || text === "/help") {
        if (isPrimary) { // 只有主管理员能访问配置菜单
            await handleAdminConfigStart(chatId, env);
        } else {
            await handleStart(chatId, env);
        }
        return;
    }
    
    // 从 D1 获取用户数据
    const user = await dbUserGetOrCreate(userId, env);
    const isBlocked = user.is_blocked;
  
    if (isBlocked) {
        return; 
    }
    
    // 主管理员在配置编辑状态中发送的文本输入
    if (isPrimary) {
        const adminStateJson = await dbAdminStateGet(userId, env);
        if (adminStateJson) {
            await handleAdminConfigInput(userId, text, adminStateJson, env);
            return;
        }
        
        // --- 核心修复: 确保主管理员用户跳过验证 ---
        if (user.user_state !== "verified") {
            // 更新本地 user 对象和 D1 数据库
            user.user_state = "verified"; 
            await dbUserUpdate(userId, { user_state: "verified" }, env); 
        }
        // --- 修复结束 ---
    }
    
    // --- [新增] 协管员绕过验证逻辑 ---
    if (isAdmin && user.user_state !== "verified") {
        user.user_state = "verified"; 
        await dbUserUpdate(userId, { user_state: "verified" }, env); 
    }
    // --- [新增] 协管员绕过验证逻辑结束 ---
  
    // 2. 检查用户的验证状态
    const userState = user.user_state;
  
    if (userState === "pending_verification" || 
        (userState === "new" && text && !text.startsWith('/'))) { // <-- 【这里是修复点】
        await handleVerification(chatId, text, env);
    } else if (userState === "verified") {
        
        // --- [关键词屏蔽检查] ---
        const blockKeywords = await getBlockKeywords(env); // 获取 JSON 数组
        const blockThreshold = parseInt(await getConfig('block_threshold', env, "5"), 10) || 5; 
        
        if (blockKeywords.length > 0 && text) { 
            let currentCount = user.block_count;
            
            for (const keyword of blockKeywords) {
                try {
                    // 使用新结构中的字符串构建 RegExp
                    const regex = new RegExp(keyword, 'gi'); 
                    if (regex.test(text)) {
                        currentCount += 1;
                        
                        // 更新 D1 中的屏蔽计数
                        await dbUserUpdate(userId, { block_count: currentCount }, env);
                        
                        const blockNotification = `⚠️ 您的消息触发了屏蔽关键词过滤器 (${currentCount}/${blockThreshold}次)，此消息已被丢弃，不会转发给对方。`;
                        
                        if (currentCount >= blockThreshold) {
                            // 达到阈值，自动屏蔽用户 (is_blocked = 1)
                            await dbUserUpdate(userId, { is_blocked: true }, env);
                            const autoBlockMessage = `❌ 您已多次触发屏蔽关键词，根据设置，您已被自动屏蔽。机器人将不再接收您的任何消息。`;
                            
                            await telegramApi(env.BOT_TOKEN, "sendMessage", { chat_id: chatId, text: blockNotification });
                            await telegramApi(env.BOT_TOKEN, "sendMessage", { chat_id: chatId, text: autoBlockMessage });
                            return;
                        }
                        
                        await telegramApi(env.BOT_TOKEN, "sendMessage", {
                            chat_id: chatId,
                            text: blockNotification,
                        });
  
                        return; 
                    }
                } catch(e) {
                    console.error("Invalid keyword block regex:", keyword, e);
                    // 忽略无效的正则，继续检查下一个
                }
            }
        }
  
        // --- [转发内容过滤检查] ---
        const filters = {
            // 媒体类型
            media: (await getConfig('enable_image_forwarding', env, 'true')).toLowerCase() === 'true',
            link: (await getConfig('enable_link_forwarding', env, 'true')).toLowerCase() === 'true',
            text: (await getConfig('enable_text_forwarding', env, 'true')).toLowerCase() === 'true',
            audio_voice: (await getConfig('enable_audio_forwarding', env, 'true')).toLowerCase() === 'true', 
            sticker_gif: (await getConfig('enable_sticker_forwarding', env, 'true')).toLowerCase() === 'true', 
            
            // [⭐️ 新增/修改] 三种细分的转发类型
            user_forward: (await getConfig('enable_user_forwarding', env, 'true')).toLowerCase() === 'true', // 用户转发
            group_forward: (await getConfig('enable_group_forwarding', env, 'true')).toLowerCase() === 'true', // 群组转发
            channel_forward: (await getConfig('enable_channel_forwarding', env, 'true')).toLowerCase() === 'true', // 频道转发
        };
  
        let isForwardable = true;
        let filterReason = '';
  
        const hasLinks = (msg) => {
            const entities = msg.entities || msg.caption_entities || [];
            return entities.some(entity => entity.type === 'url' || entity.type === 'text_link');
        };
  
        // 1. [⭐️ 修改逻辑] 细分转发类型检查
        if (message.forward_from) {
            // 来自“用户”的转发 (forward_from 存在即为用户)
            if (!filters.user_forward) {
                isForwardable = false;
                filterReason = '用户转发消息';
            }
        } else if (message.forward_from_chat) {
            // 来自“对话”的转发 (频道 或 群组)
            const type = message.forward_from_chat.type;
            if (type === 'channel') {
                if (!filters.channel_forward) {
                    isForwardable = false;
                    filterReason = '频道转发消息';
                }
            } else if (type === 'group' || type === 'supergroup') {
                if (!filters.group_forward) {
                    isForwardable = false;
                    filterReason = '群组转发消息';
                }
            }
        }
        // 2. 音频文件和语音消息
        else if (message.audio || message.voice) {
            if (!filters.audio_voice) {
                isForwardable = false;
                filterReason = '音频或语音消息';
            }
        }
        // 3. 贴纸，emojy，gif (sticker, animation)
        else if (message.sticker || message.animation) {
             if (!filters.sticker_gif) {
                isForwardable = false;
                filterReason = '贴纸或GIF';
            }
        }
        // 4. 其他媒体（Photo, Video, Document） - 使用 'media' (原 enable_image_forwarding)
        else if (message.photo || message.video || message.document) {
            if (!filters.media) {
                isForwardable = false;
                filterReason = '媒体内容（图片/视频/文件）';
            }
        } 
        
        // 5. 链接检查 (保留原逻辑，作用于任何包含链接的消息)
        if (isForwardable && hasLinks(message)) {
            if (!filters.link) {
                isForwardable = false;
                filterReason = filterReason ? `${filterReason} (并包含链接)` : '包含链接的内容';
            }
        }
  
        // 6. 纯文本检查 (保留原逻辑)
        // 检查是否是纯文本（排除所有媒体和转发类型）
        const isPureText = message.text && 
                           !message.photo && !message.video && !message.document && 
                           !message.sticker && !message.audio && !message.voice && 
                           !message.forward_from_chat && !message.forward_from && !message.animation; 
        
        if (isForwardable && isPureText) {
            if (!filters.text) {
                isForwardable = false;
                filterReason = '纯文本内容';
            }
        }
  
        if (!isForwardable) {
            const filterNotification = `此消息已被过滤：${filterReason}。根据设置，此类内容不会转发给对方。`;
            await telegramApi(env.BOT_TOKEN, "sendMessage", {
                chat_id: chatId,
                text: filterNotification,
            });
            return; 
        }
        
        // --- [Keyword Auto-Reply Check] ---
        const autoResponseRules = await getAutoReplyRules(env); // 获取 JSON 数组
        if (autoResponseRules.length > 0 && text) { 
            
            for (const rule of autoResponseRules) {
                try {
                    // 使用新结构中的 keywords 字符串构建 RegExp
                    const regex = new RegExp(rule.keywords, 'gi'); 
                    if (regex.test(text)) {
                        const autoReplyPrefix = "此消息为自动回复\n\n";
                        await telegramApi(env.BOT_TOKEN, "sendMessage", {
                            chat_id: chatId,
                            text: autoReplyPrefix + rule.response,
                        });
                        return; 
                    }
                } catch(e) {
                    console.error("Invalid auto-reply regex:", rule.keywords, e);
                    // 忽略无效的正则，继续检查下一个
                }
            }
        }
        
        await handleRelayToTopic(message, user, env); // 传递 user 对象
        
    } else {
        await telegramApi(env.BOT_TOKEN, "sendMessage", {
            chat_id: chatId,
            text: "请使用 /start 命令开始。",
        });
    }
  }
  
  // --- 验证逻辑 (使用 D1) ---
  
  async function handleStart(chatId, env) {
      const welcomeMessage = await getConfig('welcome_msg', env, "欢迎！在使用之前，请先完成人机验证。");
      
      const defaultVerificationQuestion = 
          "问题：1+1=?\n\n" +
          "提示：\n" +
          "1. 正确答案不是“2”。\n" +
          "2. 答案在机器人简介内，请看简介的答案进行回答。";
          
      const verificationQuestion = await getConfig('verif_q', env, defaultVerificationQuestion);
  
      await telegramApi(env.BOT_TOKEN, "sendMessage", { chat_id: chatId, text: welcomeMessage });
      await telegramApi(env.BOT_TOKEN, "sendMessage", { chat_id: chatId, text: verificationQuestion });
      
      // 更新 D1 中的用户状态
      await dbUserUpdate(chatId, { user_state: "pending_verification" }, env);
  }
  
  async function handleVerification(chatId, answer, env) {
      // 获取期望答案字符串，例如 "8|27|29"
      const expectedAnswerString = await getConfig('verif_a', env, "3"); 
      
      // 1. 修正后的逻辑：将期望答案字符串按 '|' 分割成数组，
      //    并对每个答案进行去空格和转小写处理。
      const expectedAnswers = expectedAnswerString.split('|').map(a => a.trim().toLowerCase()); 
      
      // 2. 对用户输入的答案进行去空格和转小写处理
      const trimmedAndLowercasedAnswer = answer.trim().toLowerCase();
  
      // 3. 检查用户输入的答案是否在期望答案列表中 (忽略大小写和空格)
      // 只要匹配 expectedAnswers 中的任意一个答案，即为通过
      const isCorrect = expectedAnswers.some(expected => trimmedAndLowercasedAnswer === expected);
  
      if (isCorrect) {
          await telegramApi(env.BOT_TOKEN, "sendMessage", {
              chat_id: chatId,
              text: "🎉 耶！验证成功啦！可以开始聊天咯！",
          });
          // 更新 D1 中的用户状态
          await dbUserUpdate(chatId, { user_state: "verified" }, env);
      } else {
          await telegramApi(env.BOT_TOKEN, "sendMessage", {
              chat_id: chatId,
              text: "🥺 抱歉哦，这次没有猜对呢！ 嘘！🤫 如果简介没有答案，那就在主人的心里哦，快去找主人要答案吧！",
          });
      }
  }
  
  /**
   * [修改] 处理管理员在话题中修改消息的逻辑。
   * 现在会查询原始消息内容和时间，并以详细格式通知用户。
   */
  async function handleAdminEditedReply(editedMessage, env) {
    // 检查是否是话题内的消息
    if (!editedMessage.is_topic_message || !editedMessage.message_thread_id) return;
  
    // 检查是否来自管理员群组
    const adminGroupIdStr = env.ADMIN_GROUP_ID.toString();
    if (editedMessage.chat.id.toString() !== adminGroupIdStr) return;
  
    // 忽略机器人自己的消息
    if (editedMessage.from && editedMessage.from.is_bot) return;
  
    // 检查消息发送者是否是授权协管员或主管理员
    const senderId = editedMessage.from.id.toString();
    const isAuthorizedAdmin = await isAdminUser(senderId, env);
    
    if (!isAuthorizedAdmin) {
        return; 
    }
  
    const topicId = editedMessage.message_thread_id.toString();
    // 从 D1 根据 topic_id 查找 user_id (私聊目标)
    const userId = await dbTopicUserGet(topicId, env);
    if (!userId) return;
  
    // 1. 从消息表中查找原始消息的文本和发送日期
    const messageId = editedMessage.message_id.toString();
    const newText = editedMessage.text || editedMessage.caption || "[媒体内容]";

    // [⭐️ 优化] 若 message_map 中有双向映射，优先原地静默编辑对方私聊中的对应消息
    try {
        const mapRow = await dbMessageMapGetByAdminMsgId(messageId, env);
        if (mapRow && mapRow.direction === 'out' && mapRow.user_id.toString() === userId.toString()) {
            if (editedMessage.text && mapRow.content_type === 'text') {
                await telegramApi(env.BOT_TOKEN, "editMessageText", {
                    chat_id: userId,
                    message_id: Number(mapRow.user_msg_id),
                    text: editedMessage.text,
                });
                await dbMessageDataPut(userId, messageId, { text: newText, date: editedMessage.edit_date || editedMessage.date }, env);
                return;
            } else if (editedMessage.caption !== undefined && (mapRow.content_type === 'caption' || mapRow.content_type === 'media')) {
                await telegramApi(env.BOT_TOKEN, "editMessageCaption", {
                    chat_id: userId,
                    message_id: Number(mapRow.user_msg_id),
                    caption: editedMessage.caption || "",
                });
                await dbMessageDataPut(userId, messageId, { text: newText, date: editedMessage.edit_date || editedMessage.date }, env);
                return;
            }
        }
    } catch (directEditErr) {
        console.warn("Direct edit on user message failed, falling back to notification:", directEditErr?.message || directEditErr);
    }

    // 使用 user_id (私聊ID) + messageId (管理员群组消息ID) 作为键
    const storedMessage = await dbMessageDataGet(userId, messageId, env);
    if (!storedMessage) return; // 找不到原始消息，无法通知
  
    // 2. 格式化时间 (使用新增的 formatTimestamp 函数)
    // storedMessage.date 存储的是原发送时间或上次编辑后的时间
    const originalTime = formatTimestamp(storedMessage.date); 
    // editedMessage.edit_date 是本次编辑的时间
    const editTime = formatTimestamp(editedMessage.edit_date || editedMessage.date); 
    
    // 3. 构造通知文本 (使用 HTML 解析模式以支持 <b> 和 <code>)
    const notificationText = `
  ⚠️ <b>管理员编辑了回复</b>
  ---
  <b>原发送/上次编辑时间:</b> <code>${originalTime}</code>
  <b>本次编辑时间:</b> <code>${editTime}</code>
  <b>原消息内容：</b>
  ${escapeHtml(storedMessage.text)}
  <b>新消息内容：</b>
  ${escapeHtml(newText)}
    `.trim();
  
    try {
        await telegramApi(env.BOT_TOKEN, "sendMessage", {
            chat_id: userId,
            text: notificationText,
            parse_mode: "HTML",
        });
  
        // 4. 更新消息表中的存储内容 (用于下次编辑时作为"原消息")
        await dbMessageDataPut(userId, messageId, { text: newText, date: editedMessage.edit_date || editedMessage.date }, env);
  
    } catch (e) {
        // 如果发送失败，记录错误
        console.error("handleAdminEditedReply: Failed to send edited message to user:", e?.message || e);
    }
  }
  
  // --- 管理员配置主菜单逻辑 (使用 D1) ---
  
  async function handleAdminConfigStart(chatId, env, messageId = 0) { // <--- MODIFIED: 增加 messageId 参数
    const isPrimary = isPrimaryAdmin(chatId, env);
    if (!isPrimary) {
        // 非主管理员不显示配置菜单
        await telegramApi(env.BOT_TOKEN, "sendMessage", { chat_id: chatId, text: "您是授权协管员，已绕过验证。此菜单仅供主管理员使用。", });
        return;
    }
    
    const menuText = `
  ⚙️ <b>机器人主配置菜单</b>
  
  请选择要管理的配置类别：
    `.trim();
  
    const menuKeyboard = {
        inline_keyboard: [
            // 第一行：配置
            [{ text: "📝 基础配置 (验证问答)", callback_data: "config:menu:base" }],
            // 第二行：功能
            [{ text: "🤖 自动回复管理", callback_data: "config:menu:autoreply" }],
            [{ text: "🚫 关键词屏蔽管理", callback_data: "config:menu:keyword" }],
            // 第三行：过滤
            [{ text: "🔗 按类型过滤管理", callback_data: "config:menu:filter" }],
            // 协管员授权设置按钮
            [{ text: "🧑‍💻 协管员授权设置", callback_data: "config:menu:authorized" }], 
            // 备份群组设置按钮
            [{ text: "💾 备份群组设置", callback_data: "config:menu:backup" }], 
            // [新增] 双向删除与撤回设置按钮
            [{ text: "🗑️ 双向删除/撤回设置", callback_data: "config:menu:delsync" }],
            // 第四行：刷新
            [{ text: "🔄 刷新主菜单", callback_data: "config:menu" }],
        ]
    };
  
    // 清除任何未完成的编辑状态
    await dbAdminStateDelete(chatId, env);
  
    // [优化] 统一的编辑/发送逻辑：如果提供了 messageId，则编辑；否则发送新消息。
    const apiMethod = (messageId && messageId !== 0) ? "editMessageText" : "sendMessage";
    const params = {
        chat_id: chatId,
        text: menuText,
        parse_mode: "HTML",
        reply_markup: menuKeyboard,
    };
    if (apiMethod === "editMessageText") {
        params.message_id = messageId;
    }
    
    // 尝试执行操作，如果编辑失败（如消息已删除），则发送新消息作为回退。
    await telegramApi(env.BOT_TOKEN, apiMethod, params).catch(e => {
        if (apiMethod === "editMessageText") {
            console.warn("Edit main menu failed, attempting to send new message instead:", e.message);
            // Fallback to sending new message (ignore if this also fails)
            delete params.message_id; 
            telegramApi(env.BOT_TOKEN, "sendMessage", params).catch(e2 => console.error("Fallback sendMessage also failed:", e2.message));
        } else {
            console.error("Error sending main menu:", e.message);
        }
    });
  }
  
  /**
  * 基础配置子菜单 - 兼容编辑和发送新消息
  */
  async function handleAdminBaseConfigMenu(chatId, messageId, env) {
    const welcomeMsg = await getConfig('welcome_msg', env, "欢迎！...");
    const verifQ = await getConfig('verif_q', env, "问题：1+1=?...");
    const verifA = await getConfig('verif_a', env, "3");
  
    const menuText = `
  ⚙️ <b>基础配置 (人机验证)</b>
  
  <b>当前设置:</b>
  • 欢迎消息: ${escapeHtml(welcomeMsg).substring(0, 30)}...
  • 验证问题: ${escapeHtml(verifQ).substring(0, 30)}...
  • 验证答案: <code>${escapeHtml(verifA)}</code>
  
  请选择要修改的配置项:
    `.trim();
  
    const menuKeyboard = {
        inline_keyboard: [
            [{ text: "📝 编辑欢迎消息", callback_data: "config:edit:welcome_msg" }],
            [{ text: "❓ 编辑验证问题", callback_data: "config:edit:verif_q" }],
            [{ text: "🔑 编辑验证答案", callback_data: "config:edit:verif_a" }],
            [{ text: "⬅️ 返回主菜单", callback_data: "config:menu" }],
        ]
    };
  
    const apiMethod = (messageId && messageId !== 0) ? "editMessageText" : "sendMessage";
    const params = {
        chat_id: chatId,
        text: menuText,
        parse_mode: "HTML",
        reply_markup: menuKeyboard,
    };
    if (apiMethod === "editMessageText") {
        params.message_id = messageId;
    }
    await telegramApi(env.BOT_TOKEN, apiMethod, params);
  }
  
  /**
  * [新增] 协管员授权设置子菜单
  */
  async function handleAdminAuthorizedConfigMenu(chatId, messageId, env) {
    const primaryAdmins = env.ADMIN_IDS ? env.ADMIN_IDS.split(',').map(id => id.trim()).filter(id => id !== "") : [];
    const authorizedAdmins = await getAuthorizedAdmins(env);
    
    const allAdmins = [...new Set([...primaryAdmins, ...authorizedAdmins])]; // 合并并去重
    const authorizedCount = authorizedAdmins.length;
  
    const menuText = `
  🧑‍💻 <b>协管员授权设置</b>
  
  <b>主管理员 (来自 ENV):</b> <code>${primaryAdmins.join(', ')}</code>
  <b>已授权协管员 (来自 D1):</b> <code>${authorizedAdmins.join(', ') || '无'}</code>
  <b>总管理员/协管员数量:</b> ${allAdmins.length} 人
  
  <b>注意：</b>
  1. 协管员 ID 或用户名必须与群组话题中的回复者一致。
  2. 协管员的私聊会自动绕过验证。
  3. 输入格式：ID 或用户名，多个用逗号分隔。
  
  请选择要修改的配置项:
    `.trim();
  
    const menuKeyboard = {
        inline_keyboard: [
            [{ text: "✏️ 设置/修改协管员列表", callback_data: "config:edit:authorized_admins" }],
            [{ text: `🗑️ 清空协管员列表 (${authorizedCount}人)`, callback_data: "config:edit:authorized_admins_clear" }],
            [{ text: "⬅️ 返回主菜单", callback_data: "config:menu" }],
        ]
    };
  
    const apiMethod = (messageId && messageId !== 0) ? "editMessageText" : "sendMessage";
    const params = {
        chat_id: chatId,
        text: menuText,
        parse_mode: "HTML",
        reply_markup: menuKeyboard,
    };
    if (apiMethod === "editMessageText") {
        params.message_id = messageId;
    }
    await telegramApi(env.BOT_TOKEN, apiMethod, params);
  }
  
  /**
  * 自动回复子菜单 - 兼容编辑和发送新消息
  */
  async function handleAdminAutoReplyMenu(chatId, messageId, env) {
    const rules = await getAutoReplyRules(env);
    const ruleCount = rules.length;
    
    const menuText = `
  🤖 <b>自动回复管理</b>
  
  当前规则总数：<b>${ruleCount}</b> 条。
  
  请选择操作：
    `.trim();
  
    const menuKeyboard = {
        inline_keyboard: [
            [{ text: "➕ 新增自动回复规则", callback_data: "config:add:keyword_responses" }],
            [{ text: `🗑️ 管理/删除现有规则 (${ruleCount}条)`, callback_data: "config:list:keyword_responses" }],
            [{ text: "⬅️ 返回主菜单", callback_data: "config:menu" }],
        ]
    };
  
    const apiMethod = (messageId && messageId !== 0) ? "editMessageText" : "sendMessage";
    const params = {
        chat_id: chatId,
        text: menuText,
        parse_mode: "HTML",
        reply_markup: menuKeyboard,
    };
    if (apiMethod === "editMessageText") {
        params.message_id = messageId;
    }
    await telegramApi(env.BOT_TOKEN, apiMethod, params);
  }
  
  /**
  * 关键词屏蔽子菜单 - 兼容编辑和发送新消息
  */
  async function handleAdminKeywordBlockMenu(chatId, messageId, env) {
    const blockKeywords = await getBlockKeywords(env);
    const keywordCount = blockKeywords.length;
    const blockThreshold = await getConfig('block_threshold', env, "5");
  
    const menuText = `
  🚫 <b>关键词屏蔽管理</b>
  
  当前屏蔽关键词总数：<b>${keywordCount}</b> 个。
  屏蔽次数阈值：<code>${escapeHtml(blockThreshold)}</code> 次。
  
  请选择操作：
    `.trim();
  
    const menuKeyboard = {
        inline_keyboard: [
            [{ text: "➕ 新增屏蔽关键词", callback_data: "config:add:block_keywords" }],
            [{ text: `🗑️ 管理/删除现有关键词 (${keywordCount}个)`, callback_data: "config:list:block_keywords" }],
            [{ text: `✏️ 修改屏蔽次数阈值 (${blockThreshold}次)`, callback_data: "config:edit:block_threshold" }],
            [{ text: "⬅️ 返回主菜单", callback_data: "config:menu" }],
        ]
    };
  
    const apiMethod = (messageId && messageId !== 0) ? "editMessageText" : "sendMessage";
    const params = {
        chat_id: chatId,
        text: menuText,
        parse_mode: "HTML",
        reply_markup: menuKeyboard,
    };
    if (apiMethod === "editMessageText") {
        params.message_id = messageId;
    }
    await telegramApi(env.BOT_TOKEN, apiMethod, params);
  }
  
  /**
  * [新增] 备份群组配置菜单
  */
  async function handleAdminBackupConfigMenu(chatId, messageId, env) {
    const backupGroupId = await getConfig('backup_group_id', env, "");
    
    const statusText = backupGroupId ? `✅ 已设置: <code>${escapeHtml(backupGroupId)}</code>` : "❌ 未设置";
  
    const menuText = `
  💾 <b>消息备份群组设置</b>
  
  <b>当前群组 ID:</b> ${statusText}
  
  <b>注意：</b>
  1. 群组必须是超级群组，且 Bot 必须是管理员。
  2. 设置后，所有用户消息的副本都会转发到此群组。
  
  请选择操作：
    `.trim();
  
    const menuKeyboard = {
        inline_keyboard: [
            [{ text: "✏️ 设置/修改备份群组 ID", callback_data: "config:edit:backup_group_id" }],
            [{ text: "🗑️ 清除备份群组 ID", callback_data: "config:edit:backup_group_id_clear" }],
            [{ text: "⬅️ 返回主菜单", callback_data: "config:menu" }],
        ]
    };
  
    const apiMethod = (messageId && messageId !== 0) ? "editMessageText" : "sendMessage";
    const params = {
        chat_id: chatId,
        text: menuText,
        parse_mode: "HTML",
        reply_markup: menuKeyboard,
    };
    if (apiMethod === "editMessageText") {
        params.message_id = messageId;
    }
    await telegramApi(env.BOT_TOKEN, apiMethod, params);
  }

  /**
  * [新增] 双向删除与表情撤回设置子菜单
  */
  async function handleAdminDeleteSyncMenu(chatId, messageId, env) {
    const reactionEnabled = (await getConfig('enable_reaction_delete', env, 'true')).toLowerCase() === 'true';
    const triggerEmojis = await getDeleteTriggerEmojis(env);
    const statusText = reactionEnabled ? "✅ <b>已开启</b>" : "❌ <b>已关闭</b>";

    const menuText = `
🗑️ <b>双向删除 / 撤回设置</b>

<b>支持的操作（管理员/协管员均可用，覆盖双方消息）：</b>
• 回复任意消息发送 <code>/del</code>（或 <code>.d</code> / <code>/撤回</code>）→ 双端撤回单条消息
• 话题内发送 <code>/clear</code> 或 <code>/clear 20</code> → 双端清空全部或最近 N 条记录
• 表情快捷撤回状态：${statusText}
• 当前触发表情：<code>${escapeHtml(triggerEmojis.join(', '))}</code>

<b>使用表情撤回前，请务必点击下方「同步 Webhook」开启 <code>message_reaction</code> 事件订阅</b>，并确认机器人在管理群拥有「删除消息」权限。
    `.trim();

    const menuKeyboard = {
        inline_keyboard: [
            [{ text: reactionEnabled ? "❌ 关闭表情快捷撤回" : "✅ 开启表情快捷撤回", callback_data: `config:toggle_delsync:enable_reaction_delete:${reactionEnabled ? 'false' : 'true'}` }],
            [{ text: "✏️ 修改触发表情 (逗号分隔)", callback_data: "config:edit:delete_reaction_emojis" }],
            [{ text: "🔄 一键同步 Webhook (启用表情撤回)", callback_data: "config:sync_webhook" }],
            [{ text: "⬅️ 返回主菜单", callback_data: "config:menu" }],
        ]
    };

    const apiMethod = (messageId && messageId !== 0) ? "editMessageText" : "sendMessage";
    const params = {
        chat_id: chatId,
        text: menuText,
        parse_mode: "HTML",
        reply_markup: menuKeyboard,
    };
    if (apiMethod === "editMessageText") {
        params.message_id = messageId;
    }
    await telegramApi(env.BOT_TOKEN, apiMethod, params);
  }

  /**
  * [新增] 规则列表和删除界面
  */
  async function handleAdminRuleList(chatId, messageId, env, key) {
    let rules = [];
    let menuText = "";
    let backCallback = "";
    if (key === 'keyword_responses') {
        rules = await getAutoReplyRules(env);
        menuText = `
  🤖 <b>自动回复规则列表 (${rules.length}条)</b>
  请点击右侧按钮删除对应规则。
  因为数据库限制，点击删除后界面不会刷新实际已经执行
  请点击返回上一级菜单后重新进入就可以看到了
  规则格式：<code>关键词表达式</code> ➡️ <code>回复内容</code>
  ---
  `.trim();
        backCallback = "config:menu:autoreply";
    } else if (key === 'block_keywords') {
        rules = await getBlockKeywords(env);
        menuText = `
  🚫 <b>屏蔽关键词列表 (${rules.length}个)</b>
  请点击右侧按钮删除对应关键词。
  因为数据库限制，点击删除后界面不会刷新实际已经执行
  请点击返回上一级菜单后重新进入就可以看到了
  关键词格式：<code>关键词表达式</code>
  ---
  `.trim();
        backCallback = "config:menu:keyword";
    } else {
        return;
    }
  
    const ruleButtons = [];
    if (rules.length === 0) {
        menuText += "\n\n<i>（列表为空）</i>";
    } else {
        rules.forEach((rule, index) => {
            let label = "";
            let deleteId = "";
            if (key === 'keyword_responses') {
                // 自动回复规则：使用 ID 进行删除
                const keywordsSnippet = rule.keywords.substring(0, 15);
                const responseSnippet = rule.response.substring(0, 20);
                label = `${index + 1}. <code>${escapeHtml(keywordsSnippet)}...</code> ➡️ ${escapeHtml(responseSnippet)}...`;
                deleteId = rule.id;
            } else if (key === 'block_keywords') {
                // 屏蔽关键词：直接使用关键词字符串作为 ID (确保唯一)
                const keywordSnippet = rule.substring(0, 25);
                label = `${index + 1}. <code>${escapeHtml(keywordSnippet)}...</code>`;
                deleteId = rule;
            }
  
            // 添加列表信息到文本
            menuText += `\n${label}`;
  
            // 添加删除按钮
            ruleButtons.push([
                { 
                    text: `🗑️ 删除 ${index + 1}`,
                    // config:delete:key:value_to_delete
                    callback_data: `config:delete:${key}:${deleteId}`
                }
            ]);
        });
    }
  
    const finalKeyboard = {
        inline_keyboard: [
            ...ruleButtons,
            [{ text: "⬅️ 返回", callback_data: backCallback }]
        ]
    };
  
    const apiMethod = (messageId && messageId !== 0) ? "editMessageText" : "sendMessage";
    const params = {
        chat_id: chatId,
        text: menuText,
        parse_mode: "HTML",
        reply_markup: finalKeyboard,
    };
    if (apiMethod === "editMessageText") {
        params.message_id = messageId;
    }
    await telegramApi(env.BOT_TOKEN, apiMethod, params);
  }
  
  /**
  * [新增] 处理关键词和自动回复的删除操作
  */
  async function handleAdminRuleDelete(chatId, messageId, env, key, deleteValue) {
    let rules = [];
    let typeName = "";
  
    if (key === 'keyword_responses') {
        rules = await getAutoReplyRules(env);
        typeName = "自动回复规则";
        // 自动回复规则按 ID (时间戳) 删除
        const newRules = rules.filter(rule => rule.id.toString() !== deleteValue.toString());
        await dbConfigPut(key, JSON.stringify(newRules), env);
    } else if (key === 'block_keywords') {
        rules = await getBlockKeywords(env);
        typeName = "屏蔽关键词";
        // 屏蔽关键词按字符串内容删除
        const newRules = rules.filter(keyword => keyword !== deleteValue);
        await dbConfigPut(key, JSON.stringify(newRules), env);
    } else {
        return;
    }
  
    await telegramApi(env.BOT_TOKEN, "answerCallbackQuery", {
        callback_query_id: chatId,
        text: `✅ ${typeName}已删除并更新。`,
        show_alert: false
    });
  
    // 刷新列表菜单
    await handleAdminRuleList(chatId, messageId, env, key);
  }
  
/**
* 按类型过滤子菜单 - [⭐️ 现代美化版]
* 放弃强制对齐的表格，使用清爽的列表样式
*/
async function handleAdminTypeBlockMenu(chatId, messageId, env) {
    // 获取当前状态
    const mediaStatus = (await getConfig('enable_image_forwarding', env, 'true')).toLowerCase() === 'true'; 
    const linkStatus = (await getConfig('enable_link_forwarding', env, 'true')).toLowerCase() === 'true';
    const textStatus = (await getConfig('enable_text_forwarding', env, 'true')).toLowerCase() === 'true';
    const audioVoiceStatus = (await getConfig('enable_audio_forwarding', env, 'true')).toLowerCase() === 'true';
    const stickerGifStatus = (await getConfig('enable_sticker_forwarding', env, 'true')).toLowerCase() === 'true';
    const userForwardStatus = (await getConfig('enable_user_forwarding', env, 'true')).toLowerCase() === 'true'; 
    const groupForwardStatus = (await getConfig('enable_group_forwarding', env, 'true')).toLowerCase() === 'true'; 
    const channelForwardStatus = (await getConfig('enable_channel_forwarding', env, 'true')).toLowerCase() === 'true'; 
  
    // [⭐️ 样式优化] 状态显示：前面放 Emoji，文字简短
    // 这种格式： "✅ 允许" 或 "❌ 屏蔽"
    const s = (status) => status ? "✅ <b>允许</b>" : "❌ <b>屏蔽</b>";
    
    // 回调数据构造
    const cb = (key, status) => `config:toggle:${key}:${status ? 'false' : 'true'}`;
    
    // 按钮上的文字（为了按钮整齐，按钮上可以保留纯文字描述）
    const btnText = (status) => status ? "✅ 允许" : "❌ 屏蔽";
  
    // [⭐️ 核心修改] 现代列表排版
    // 1. 移除 <pre> 标签（去掉灰色背景）
    // 2. 使用 序号. 状态 | 项目名称 的格式
    // 3. 加粗项目名称，突出重点
    const menuText = `
🔗 <b>按类型过滤管理</b>
点击下方按钮切换状态。

<b>--- 转发来源控制 ---</b>
1. ${s(userForwardStatus)} | 转发消息 (用户)
2. ${s(groupForwardStatus)} | 转发消息 (群组)
3. ${s(channelForwardStatus)} | 转发消息 (频道)

<b>--- 媒体类型控制 ---</b>
4. ${s(audioVoiceStatus)} | 音频/语音消息
5. ${s(stickerGifStatus)} | 贴纸/GIF (动画)
6. ${s(mediaStatus)} | 图片/视频/文件

<b>--- 基础内容控制 ---</b>
7. ${s(linkStatus)} | 链接消息
8. ${s(textStatus)} | 纯文本消息
    `.trim();
  
    const menuKeyboard = {
        inline_keyboard: [
            [
                { text: `1. ${btnText(userForwardStatus)}`, callback_data: cb('enable_user_forwarding', userForwardStatus) },
                { text: `2. ${btnText(groupForwardStatus)}`, callback_data: cb('enable_group_forwarding', groupForwardStatus) }
            ],
            [
                { text: `3. ${btnText(channelForwardStatus)}`, callback_data: cb('enable_channel_forwarding', channelForwardStatus) },
                { text: `4. ${btnText(audioVoiceStatus)}`, callback_data: cb('enable_audio_forwarding', audioVoiceStatus) }
            ],
            [
                { text: `5. ${btnText(stickerGifStatus)}`, callback_data: cb('enable_sticker_forwarding', stickerGifStatus) },
                { text: `6. ${btnText(mediaStatus)}`, callback_data: cb('enable_image_forwarding', mediaStatus) }
            ],
            [
                { text: `7. ${btnText(linkStatus)}`, callback_data: cb('enable_link_forwarding', linkStatus) },
                { text: `8. ${btnText(textStatus)}`, callback_data: cb('enable_text_forwarding', textStatus) }
            ],
            [{ text: "⬅️ 返回主菜单", callback_data: "config:menu" }],
        ]
    };
  
    const apiMethod = (messageId && messageId !== 0) ? "editMessageText" : "sendMessage";
    const params = {
        chat_id: chatId,
        text: menuText,
        parse_mode: "HTML",
        reply_markup: menuKeyboard,
    };
    if (apiMethod === "editMessageText") {
        params.message_id = messageId;
    }
    await telegramApi(env.BOT_TOKEN, apiMethod, params);
}
  
  
  /**
  * 处理主管理员的配置输入 (处于等待输入状态)
  */
  async function handleAdminConfigInput(userId, text, adminStateJson, env) {
    let adminState;
    try {
        adminState = JSON.parse(adminStateJson);
    } catch (e) {
        // ... (处理错误状态的逻辑) ...
        await dbAdminStateDelete(userId, env);
        await telegramApi(env.BOT_TOKEN, "sendMessage", { chat_id: userId, text: "⚠️ 状态错误，已重置。请重新使用 /start 访问菜单。", });
        return;
    }
  
    if (adminState.action === 'awaiting_input') {
        
        let successMsg = "";
        let finalValue = text;
        
        // --- 特殊处理: 清除状态后返回对应的菜单 ---
        if (text.toLowerCase() === '/cancel') {
            await dbAdminStateDelete(userId, env);
            let cancelBack = "config:menu"; 
            if (adminState.key === 'block_keywords_add') { cancelBack = "config:menu:keyword"; }
            else if (adminState.key === 'keyword_responses_add') { cancelBack = "config:menu:autoreply"; }
            else if (adminState.key === 'delete_reaction_emojis') { cancelBack = "config:menu:delsync"; }
            
            await telegramApi(env.BOT_TOKEN, "sendMessage", { chat_id: userId, text: "❌ 已取消输入。", });
            // 自动跳转到取消前的菜单
            if (cancelBack === 'config:menu:keyword') { await handleAdminKeywordBlockMenu(userId, 0, env); }
            else if (cancelBack === 'config:menu:autoreply') { await handleAdminAutoReplyMenu(userId, 0, env); }
            else if (cancelBack === 'config:menu:delsync') { await handleAdminDeleteSyncMenu(userId, 0, env); }
            else { await handleAdminConfigStart(userId, env); }
            return;
        }
        
        // --- 文本值处理 ---
        if (adminState.key === 'verif_a' || adminState.key === 'block_threshold') {
            finalValue = text.trim(); // 阈值和答案仅移除首尾空格
        } else if (adminState.key === 'backup_group_id') {
            finalValue = text.trim(); // 备份群组 ID 仅移除首尾空格
        } else if (adminState.key === 'delete_reaction_emojis') {
            finalValue = text.split(/[,，\s]+/).map(s => s.trim()).filter(Boolean).join(',');
        } else if (adminState.key === 'authorized_admins') {
            // 将输入字符串按逗号分隔，并去除空格和空项，最终存储为 JSON 数组
            const adminList = text.split(',').map(id => id.trim()).filter(id => id !== "");
            finalValue = JSON.stringify(adminList); // 存储 JSON 字符串
        }
  
        // --- 新增规则逻辑 --- 
        if (adminState.key === 'block_keywords_add') {
            const blockKeywords = await getBlockKeywords(env);
            const newKeyword = finalValue.trim();
            if (newKeyword && !blockKeywords.includes(newKeyword)) {
                blockKeywords.push(newKeyword);
                await dbConfigPut('block_keywords', JSON.stringify(blockKeywords), env);
                successMsg = `✅ 屏蔽关键词 <code>${escapeHtml(newKeyword)}</code> 已添加。`;
            } else {
                successMsg = `⚠️ 屏蔽关键词未添加，内容为空或已存在。`;
            }
            // 清除状态
            await dbAdminStateDelete(userId, env);
            await telegramApi(env.BOT_TOKEN, "sendMessage", { chat_id: userId, text: successMsg, parse_mode: "HTML" });
            await handleAdminKeywordBlockMenu(userId, 0, env);
            return;
        } else if (adminState.key === 'keyword_responses_add') {
            const rules = await getAutoReplyRules(env);
            // 格式: 关键词===回复内容
            const parts = finalValue.split('===');
            if (parts.length === 2 && parts[0].trim() && parts[1].trim()) {
                const newRule = { 
                    keywords: parts[0].trim(), 
                    response: parts[1].trim(), 
                    id: Date.now(), // 使用时间戳作为唯一ID 
                };
                rules.push(newRule);
                await dbConfigPut('keyword_responses', JSON.stringify(rules), env);
                successMsg = `✅ 自动回复规则已添加。关键词: <code>${escapeHtml(newRule.keywords)}</code>`;
            } else {
                successMsg = `⚠️ 自动回复规则未添加。请确保格式正确：<code>关键词表达式===回复内容</code>`;
            }
            // 清除状态
            await dbAdminStateDelete(userId, env);
            await telegramApi(env.BOT_TOKEN, "sendMessage", { chat_id: userId, text: successMsg, parse_mode: "HTML" });
            await handleAdminAutoReplyMenu(userId, 0, env);
            return;
        }
        
        // --- 一般配置项处理 ---
        if (finalValue.length === 0 && adminState.key !== 'backup_group_id') {
            await telegramApi(env.BOT_TOKEN, "sendMessage", { chat_id: userId, text: "⚠️ 输入内容不能为空，请重新发送。", });
            return;
        }
  
        // 存储到 D1
        await dbConfigPut(adminState.key, finalValue, env);
        await dbAdminStateDelete(userId, env); // 清除状态
  
        successMsg = `✅ 配置项 <code>${adminState.key}</code> 已更新。新值：<code>${escapeHtml(finalValue).substring(0, 50)}...</code>`;
        await telegramApi(env.BOT_TOKEN, "sendMessage", { chat_id: userId, text: successMsg, parse_mode: "HTML" });
  
        // 自动跳转到对应的子菜单
        let nextMenuAction = '';
        if (adminState.key === 'welcome_msg' || adminState.key === 'verif_q' || adminState.key === 'verif_a') {
            nextMenuAction = 'config:menu:base';
        } else if (adminState.key === 'block_threshold') {
            nextMenuAction = 'config:menu:keyword';
        } else if (adminState.key === 'backup_group_id') {
            nextMenuAction = 'config:menu:backup'; // 备份群组 ID 菜单跳转
        } else if (adminState.key === 'authorized_admins') {
            nextMenuAction = 'config:menu:authorized'; // [新增] 协管员授权列表菜单跳转
        } else if (adminState.key === 'delete_reaction_emojis') {
            nextMenuAction = 'config:menu:delsync'; // [新增] 双向删除设置菜单跳转
        }
  
        // 发送一个新的菜单消息，实现自动跳转。
        if (nextMenuAction === 'config:menu:base') {
            await handleAdminBaseConfigMenu(userId, 0, env);
        } else if (nextMenuAction === 'config:menu:autoreply') {
            await handleAdminAutoReplyMenu(userId, 0, env);
        } else if (nextMenuAction === 'config:menu:keyword') {
            await handleAdminKeywordBlockMenu(userId, 0, env);
        } else if (nextMenuAction === 'config:menu:backup') {
            await handleAdminBackupConfigMenu(userId, 0, env);
        } else if (nextMenuAction === 'config:menu:authorized') {
            await handleAdminAuthorizedConfigMenu(userId, 0, env);
        } else if (nextMenuAction === 'config:menu:delsync') {
            await handleAdminDeleteSyncMenu(userId, 0, env);
        } else {
            await handleAdminConfigStart(userId, env); // 返回主菜单
        }
    } else {
        // 删除状态
        await dbAdminStateDelete(userId, env);
        // 此处错误提示已修复，不会出现 D1_ERROR:no such table:admin_state:SQLITE_ERROR
        await telegramApi(env.BOT_TOKEN, "sendMessage", { chat_id: userId, text: "⚠️ 状态错误，已重置。请重新使用 /start 访问菜单。", });
    }
  }
  
  async function handleRelayToTopic(message, user, env) { 
    const { from: userDetails, date } = message;
    const { userId, topicName, infoCard } = getUserInfo(userDetails, date);
    let topicId = user.topic_id;
    const isBlocked = user.is_blocked;
    const isMuted = user.is_muted || false; 
  
    const createTopicForUser = async () => {
        try {
            const newTopic = await telegramApi(env.BOT_TOKEN, "createForumTopic", {
                chat_id: env.ADMIN_GROUP_ID,
                name: topicName,
            });
            const newTopicId = newTopic.message_thread_id.toString();
            const { name, username } = getUserInfo(userDetails, date);
            const newInfo = { name, username, first_message_date: date };
  
            const cardMarkup = getInfoCardButtons(userId, isBlocked, isMuted);
            
            // [⭐️ 改动] 发送资料卡并获取返回的消息对象 sentMsg
            const sentMsg = await telegramApi(env.BOT_TOKEN, "sendMessage", {
                chat_id: env.ADMIN_GROUP_ID,
                message_thread_id: newTopicId,
                text: infoCard,
                parse_mode: "HTML",
                reply_markup: cardMarkup,
            });

            // [⭐️ 改动] 将 info_card_message_id 保存到数据库
            await dbUserUpdate(userId, { 
                topic_id: newTopicId, 
                user_info_json: JSON.stringify(newInfo), 
                block_count: 0,
                info_card_message_id: sentMsg.message_id.toString() // 关键：保存ID用于后续同步
            }, env);

            // --- [ 汇总话题逻辑 ] ---
            try {
                let logTopicId = await ensureLogTopicExists(env);
                if (logTopicId) {
                    const cleanGroupId = env.ADMIN_GROUP_ID.toString().replace(/^-100/, '');
                    const jumpUrl = `https://t.me/c/${cleanGroupId}/${newTopicId}`;
                    const logMarkup = JSON.parse(JSON.stringify(cardMarkup));
                    logMarkup.inline_keyboard.push([{ text: "💬 跳转到会话窗口", url: jumpUrl }]);
                    const logText = `<b>#新用户连接</b>\n话题ID: <code>${newTopicId}</code>\n\n${infoCard}`;
                    
                    // 尝试发送
                    const sendParams = { chat_id: env.ADMIN_GROUP_ID, message_thread_id: logTopicId, text: logText, parse_mode: "HTML", reply_markup: logMarkup };
                    try {
                        // [⭐️ 关键修改] 获取发送结果，并保存 ID 到 profile_log_message_id
                        const logMsg = await telegramApi(env.BOT_TOKEN, "sendMessage", sendParams);
                        await dbUserUpdate(userId, { profile_log_message_id: logMsg.message_id.toString() }, env);
                    } catch (sendErr) {
                        // 简单的错误重试逻辑
                        const errStr = sendErr.message || sendErr.toString();
                        if (errStr.includes("thread not found") || errStr.includes("TOPIC_DELETED")) {
                                await env.TG_BOT_DB.prepare("DELETE FROM config WHERE key = ?").bind('user_profile_log_topic_id').run();
                                logTopicId = await ensureLogTopicExists(env);
                                if (logTopicId) {
                                    sendParams.message_thread_id = logTopicId;
                                    const retryMsg = await telegramApi(env.BOT_TOKEN, "sendMessage", sendParams);
                                    // 重试成功也要保存 ID
                                    await dbUserUpdate(userId, { profile_log_message_id: retryMsg.message_id.toString() }, env);
                                }
                        }
                    }
                }
            } catch (logErr) {
                console.error("发送资料卡到汇总话题失败:", logErr);
            }
            // --- [ 结束 ] ---

            return newTopicId;
        } catch (e) {
            console.error("创建话题失败:", e?.message || e);
            throw e;
        }
    };
  
    const tryCopyToTopic = async (targetTopicId) => {
        const copyResult = await telegramApi(env.BOT_TOKEN, "copyMessage", {
            chat_id: env.ADMIN_GROUP_ID,
            message_thread_id: targetTopicId,
            from_chat_id: userId,
            message_id: message.message_id,
            // [⭐️ 改动] 如果被屏蔽或被静音，则静默发送
            disable_notification: isBlocked || isMuted, 
        });
        return copyResult.message_id.toString();
    };
  
    if (!topicId) {
        try {
            topicId = await createTopicForUser();
        } catch (e) {
            await telegramApi(env.BOT_TOKEN, "sendMessage", { chat_id: userId, text: "抱歉，无法创建客服话题（请稍后再试）。", });
            return;
        }
    }
  
    try {
        const adminMessageId = await tryCopyToTopic(topicId);
        // [新增] 记录用户发来消息的双向 ID 映射（支持文本及所有媒体类型）
        await dbMessageMapPut(
            adminMessageId,
            userId,
            message.message_id.toString(),
            topicId.toString(),
            'in',
            detectMessageContentType(message),
            message.date || Math.floor(Date.now() / 1000),
            env
        ).catch(mapErr => console.error("Failed to save inbound message_map:", mapErr?.message || mapErr));

        if (message.text || message.caption) {
            const messageData = { text: message.text || message.caption || '', date: message.date };
            await dbMessageDataPut(userId, message.message_id.toString(), messageData, env); 
        }
    } catch (e) {
        try {
            await dbUserUpdate(userId, { topic_id: null }, env); 
            const newTopicId = await createTopicForUser();
            try {
                const retryAdminMessageId = await tryCopyToTopic(newTopicId);
                // [新增] 话题重建后同样记录双向 ID 映射
                await dbMessageMapPut(
                    retryAdminMessageId,
                    userId,
                    message.message_id.toString(),
                    newTopicId.toString(),
                    'in',
                    detectMessageContentType(message),
                    message.date || Math.floor(Date.now() / 1000),
                    env
                ).catch(mapErr => console.error("Failed to save retry inbound message_map:", mapErr?.message || mapErr));

                if (message.text || message.caption) {
                    const messageData = { text: message.text || message.caption || '', date: message.date };
                    await dbMessageDataPut(userId, message.message_id.toString(), messageData, env); 
                }
            } catch (e2) {
                await telegramApi(env.BOT_TOKEN, "sendMessage", { chat_id: userId, text: "抱歉，消息转发失败（请稍后再试或联系管理员）。", });
                return;
            }
        } catch (createErr) {
            await telegramApi(env.BOT_TOKEN, "sendMessage", { chat_id: userId, text: "抱歉，无法创建新的客服话题（请稍后再试）。", });
            return;
        }
    }
  
    // --- 备份逻辑保持原样 ---
    const backupGroupId = await getConfig('backup_group_id', env, "");
    if (backupGroupId) {
        const userInfo = getUserInfo(message.from, user.date);
        const fromUserHeader = ` 
  <b>--- 备份消息 ---</b>
  👤 <b>来自用户:</b> <a href="tg://user?id=${userInfo.userId}">${userInfo.name || '无昵称'}</a> • ID: <code>${userInfo.userId}</code> • 用户名: ${userInfo.username} 
  ------------------
  `.trim() + '\n\n';
        const backupParams = { chat_id: backupGroupId, disable_notification: true, parse_mode: "HTML", };
        try {
            if (message.text) {
                const combinedText = fromUserHeader + message.text;
                await telegramApi(env.BOT_TOKEN, "sendMessage", { ...backupParams, text: combinedText, });
            } else if (message.caption || message.photo || message.video || message.document || message.audio || message.voice || message.sticker || message.animation) {
               await telegramApi(env.BOT_TOKEN, "sendMessage", { ...backupParams, text: fromUserHeader.trim(), parse_mode: "HTML", });
               await telegramApi(env.BOT_TOKEN, "copyMessage", { chat_id: backupGroupId, from_chat_id: userId, message_id: message.message_id, });
            }
        } catch (e) {
            console.error("消息备份转发失败:", e?.message || e);
        }
    }
}
  
  /**
  * 处理用户在私聊中修改消息的逻辑。
  */
  async function handleRelayEditedMessage(editedMessage, env) {
    const { from: user } = editedMessage;
    const userId = user.id.toString();
  
    // 获取用户数据
    const userData = await dbUserGetOrCreate(userId, env);
    const topicId = userData.topic_id;
  
    if (!topicId) {
        return;
    }
  
    // 从 D1 的 messages 表获取原始消息数据
    const storedData = await dbMessageDataGet(userId, editedMessage.message_id.toString(), env);
    let originalText = "[原始内容无法获取/非文本内容]";
    let originalDate = "[发送时间无法获取]";
    
    if (storedData) {
        originalText = storedData.text || originalText;
        originalDate = formatTimestamp(storedData.date); 
        
        // 更新 D1，将新内容存储为该消息的最新“原始”内容
        const updatedData = { 
            text: editedMessage.text || editedMessage.caption || '', 
            date: editedMessage.date // 存储原发送时间
        };
        await dbMessageDataPut(userId, editedMessage.message_id.toString(), updatedData, env);
    }
    
    const newContent = editedMessage.text || editedMessage.caption || "[非文本/媒体说明内容]";
  
    const notificationText = `
  ⚠️ <b>用户消息已修改</b>
  <b>原消息发送时间:</b> <code>${originalDate}</code>
  <b>原始信息:</b> <code>${originalText}</code>
  <b>修改后的新内容:</b>
  ${escapeHtml(newContent)}
    `.trim();
  
    try {
        await telegramApi(env.BOT_TOKEN, "sendMessage", {
            chat_id: env.ADMIN_GROUP_ID,
            text: notificationText,
            message_thread_id: topicId,
            parse_mode: "HTML",
        });
    } catch (e) {
        console.error("handleRelayEditedMessage failed:", e?.message || e);
    }
  }
  
  
  /**
  * 将管理员在话题中的回复转发回用户。
  */
  async function handleAdminReply(message, env) {
    // 检查是否是话题内的消息
    if (!message.is_topic_message || !message.message_thread_id) return; 
  
    // 检查是否来自管理员群组
    const adminGroupIdStr = env.ADMIN_GROUP_ID.toString();
    if (message.chat.id.toString() !== adminGroupIdStr) return;
  
    // 忽略机器人自己的消息
    if (message.from && message.from.is_bot) return;
  
    // 检查消息发送者是否是授权协管员或主管理员
    const senderId = message.from.id.toString();
    const isAuthorizedAdmin = await isAdminUser(senderId, env);
    
    if (!isAuthorizedAdmin) {
        // 非管理员发送的消息，忽略
        return; 
    }
  
    // 从 D1 根据 message_thread_id 查找 user_id
    const topicId = message.message_thread_id.toString();
    const userId = await dbTopicUserGet(topicId, env);
  
    if (!userId) {
        // 找不到对应的用户，无法转发
        await telegramApi(env.BOT_TOKEN, "sendMessage", {
            chat_id: adminGroupIdStr,
            message_thread_id: topicId,
            text: "❌ 找不到该话题对应的用户 ID，无法转发消息。",
        });
        return;
    }

    // --- [新增] 优先拦截管理员双向撤回 / 双向清空指令，严禁转发给用户 ---
    if (message.text) {
        if (isDeleteCommand(message.text)) {
            await handleAdminDeleteCommand(message, topicId, userId, env);
            return;
        }
        const clearSpec = parseClearCommand(message.text);
        if (clearSpec) {
            await handleAdminClearCommand(message, topicId, userId, clearSpec, env);
            return;
        }
    }
  
    // --- 消息转发逻辑 ---
    let sentMsg = null;
    try {
        if (message.text) {
             sentMsg = await telegramApi(env.BOT_TOKEN, "sendMessage", {
                chat_id: userId,
                text: message.text,
            });
        } else if (message.photo) {
            sentMsg = await telegramApi(env.BOT_TOKEN, "sendPhoto", {
                chat_id: userId,
                photo: message.photo[message.photo.length - 1].file_id, // 发送最高分辨率的图片
                caption: message.caption || "",
            });
        } else if (message.video) {
            sentMsg = await telegramApi(env.BOT_TOKEN, "sendVideo", {
                chat_id: userId,
                video: message.video.file_id,
                caption: message.caption || "",
            });
        } else if (message.audio) {
            sentMsg = await telegramApi(env.BOT_TOKEN, "sendAudio", {
                chat_id: userId,
                audio: message.audio.file_id,
                caption: message.caption || "",
            });
        } else if (message.voice) {
            sentMsg = await telegramApi(env.BOT_TOKEN, "sendVoice", {
                chat_id: userId,
                voice: message.voice.file_id,
                caption: message.caption || "",
            });
        } else if (message.sticker) {
            sentMsg = await telegramApi(env.BOT_TOKEN, "sendSticker", {
                chat_id: userId,
                sticker: message.sticker.file_id,
            });
        } else if (message.animation) {
            sentMsg = await telegramApi(env.BOT_TOKEN, "sendAnimation", {
                chat_id: userId,
                animation: message.animation.file_id,
                caption: message.caption || "",
            });
        } 
        // [⭐️ 修复开始] 添加对文件/文档 (txt, yaml, pdf, zip等) 的支持
        else if (message.document) {
            sentMsg = await telegramApi(env.BOT_TOKEN, "sendDocument", {
                chat_id: userId,
                document: message.document.file_id,
                caption: message.caption || "",
            });
        }
        // [⭐️ 修复结束]
        else {
            sentMsg = await telegramApi(env.BOT_TOKEN, "sendMessage", {
                chat_id: userId,
                text: "管理员发送了机器人无法直接转发的内容（例如投票或某些特殊媒体）。",
            });
        }
    } catch (e2) {
        console.error("handleAdminReply fallback also failed:", e2?.message || e2);
        // 如果转发失败，通知管理员
        await telegramApi(env.BOT_TOKEN, "sendMessage", {
            chat_id: adminGroupIdStr,
            message_thread_id: topicId,
            text: `❌ 转发消息给用户 ${userId} 失败: ${e2.message || e2}`,
        });
        return;
    }

    // [新增] 记录管理员发给用户消息的双向 ID 映射（支持文本、图片、视频、文件、语音、贴纸等）
    if (sentMsg && sentMsg.message_id) {
        try {
            await dbMessageMapPut(
                message.message_id.toString(),
                userId,
                sentMsg.message_id.toString(),
                topicId,
                'out',
                detectMessageContentType(message),
                message.date || Math.floor(Date.now() / 1000),
                env
            );
        } catch (mapErr) {
            console.error("Failed to save outbound message_map:", mapErr?.message || mapErr);
        }
    }
    
    // [新增] 存储消息原始内容到 messages 表 (用于处理管理员编辑消息)
    // 存储管理员发送的消息内容，以便管理员下次编辑时可以进行对比和更新。
    try {
        if (message.text || message.caption) {
            const messageData = { 
                text: message.text || message.caption || '', 
                date: message.date 
            };
            // 存储的 user_id 是私聊用户 ID，message_id 是管理员群组中消息的 ID
            await dbMessageDataPut(userId, message.message_id.toString(), messageData, env); 
        }
    } catch (e) {
        console.error("Failed to store admin message data for edit tracking:", e?.message || e);
    }
  }

  
  // --- 回调查询处理函数 ---

  /**
 * [⭐️ 新增] 同步状态到屏蔽/静音名单话题
 * 实现了：如果存在则编辑，不存在则发送，话题丢失自动重建
 */
async function syncToBlockLog(userId, user, isBlocked, isMuted, env) {
    const blockLogTopicId = await ensureBlockLogTopicExists(env);
    if (!blockLogTopicId) return;

    // 准备内容
    const userName = user.user_info?.name || userId;
    const jumpUrl = `https://t.me/c/${env.ADMIN_GROUP_ID.toString().replace(/^-100/, '')}/${user.topic_id}`;
    
    // 生成状态文本
    let statusText = "";
    if (isBlocked) statusText += "🚫 <b>用户被屏蔽</b>";
    else if (isMuted) statusText += "🔕 <b>用户被静音</b>";
    else statusText += "✅ <b>用户正常 (无屏蔽/无静音)</b>";

    const logText = `${statusText}\n` +
                    `用户: <a href="tg://user?id=${userId}">${escapeHtml(userName)}</a>\n` +
                    `ID: <code>${userId}</code>`;

    // 生成按钮 (包含跳转链接)
    const buttons = getInfoCardButtons(userId, isBlocked, isMuted);
    const logMarkup = JSON.parse(JSON.stringify(buttons));
    if (user.topic_id) {
        logMarkup.inline_keyboard.push([{ text: "💬 跳转到会话窗口", url: jumpUrl }]);
    }

    // 获取之前存储的日志消息 ID
    const storedLogMsgId = user.block_log_message_id;

    // 内部函数：尝试发送新消息并保存 ID
    const sendNewLog = async (targetTopicId) => {
        const sentMsg = await telegramApi(env.BOT_TOKEN, "sendMessage", {
            chat_id: env.ADMIN_GROUP_ID,
            message_thread_id: targetTopicId,
            text: logText,
            parse_mode: "HTML",
            reply_markup: logMarkup
        });
        // 保存新的消息 ID 到数据库
        await dbUserUpdate(userId, { block_log_message_id: sentMsg.message_id.toString() }, env);
    };

    // 逻辑 A: 如果之前发过，尝试编辑
    if (storedLogMsgId) {
        try {
            await telegramApi(env.BOT_TOKEN, "editMessageText", {
                chat_id: env.ADMIN_GROUP_ID,
                message_id: storedLogMsgId,
                text: logText,
                parse_mode: "HTML",
                reply_markup: logMarkup
            });
            return; // 编辑成功，直接结束
        } catch (e) {
            console.warn("编辑屏蔽日志失败 (可能是消息已删)，转为发送新消息:", e.message);
            // 编辑失败（消息可能被删了），清除旧 ID，继续执行发送新消息逻辑
            await dbUserUpdate(userId, { block_log_message_id: null }, env);
        }
    }

    // 逻辑 B: 发送新消息 (或编辑失败后的回退)
    try {
        await sendNewLog(blockLogTopicId);
    } catch (e) {
        const errStr = e.message || e.toString();
        // 话题丢失处理
        if (errStr.includes("thread not found") || errStr.includes("TOPIC_DELETED")) {
             console.warn("屏蔽名单话题失效，尝试重建...");
             await env.TG_BOT_DB.prepare("DELETE FROM config WHERE key = ?").bind('user_block_log_topic_id').run();
             const newLogId = await ensureBlockLogTopicExists(env);
             if (newLogId) {
                 await sendNewLog(newLogId); // 重试发送
             }
        }
    }
}
  
// [⭐️ 修改 3] 完全替换 handleCallbackQuery 函数
async function handleCallbackQuery(callbackQuery, env) {
    const chatId = callbackQuery.from.id.toString();
    const data = callbackQuery.data;
    const message = callbackQuery.message;
  
    // 1. 权限检查
    const isAdmin = await isAdminUser(chatId, env);
    if (!isAdmin) {
        await telegramApi(env.BOT_TOKEN, "answerCallbackQuery", { callback_query_id: callbackQuery.id, text: "您无权操作此菜单。", show_alert: true });
        return;
    }
    
    // 2. 配置菜单处理
    if (data.startsWith('config:')) {
        const parts = data.split(':');
        const actionType = parts[1]; 
        const keyOrAction = parts[2]; 
        const value = parts[3]; 

        // 一键同步 Webhook 单独处理 Toast 反馈，避免重复 answerCallbackQuery
        if (actionType === 'sync_webhook') {
            if (!isPrimaryAdmin(chatId, env)) {
                await telegramApi(env.BOT_TOKEN, "answerCallbackQuery", { callback_query_id: callbackQuery.id, text: "仅主管理员可执行此操作。", show_alert: true });
                return;
            }
            try {
                await syncWebhookAllowedUpdates(env);
                await telegramApi(env.BOT_TOKEN, "answerCallbackQuery", {
                    callback_query_id: callbackQuery.id,
                    text: "✅ Webhook 已同步，已启用表情撤回 (message_reaction)！",
                    show_alert: true,
                });
                await handleAdminDeleteSyncMenu(chatId, message.message_id, env);
            } catch (syncErr) {
                await telegramApi(env.BOT_TOKEN, "answerCallbackQuery", {
                    callback_query_id: callbackQuery.id,
                    text: `❌ 同步失败: ${(syncErr?.message || String(syncErr)).substring(0, 150)}`,
                    show_alert: true,
                });
            }
            return;
        }
  
        await telegramApi(env.BOT_TOKEN, "answerCallbackQuery", { callback_query_id: callbackQuery.id, text: "处理中...", show_alert: false });
  
        if (actionType === 'menu') {
            if (keyOrAction === 'base') { await handleAdminBaseConfigMenu(chatId, message.message_id, env); } 
            else if (keyOrAction === 'autoreply') { await handleAdminAutoReplyMenu(chatId, message.message_id, env); } 
            else if (keyOrAction === 'keyword') { await handleAdminKeywordBlockMenu(chatId, message.message_id, env); } 
            else if (keyOrAction === 'filter') { await handleAdminTypeBlockMenu(chatId, message.message_id, env); } 
            else if (keyOrAction === 'backup') { await handleAdminBackupConfigMenu(chatId, message.message_id, env); } 
            else if (keyOrAction === 'authorized') { await handleAdminAuthorizedConfigMenu(chatId, message.message_id, env); } 
            else if (keyOrAction === 'delsync') { await handleAdminDeleteSyncMenu(chatId, message.message_id, env); }
            else { await handleAdminConfigStart(chatId, env, message.message_id); }
        } else if (actionType === 'toggle' && keyOrAction && value) {
            await dbConfigPut(keyOrAction, value, env);
            await handleAdminTypeBlockMenu(chatId, message.message_id, env); 
        } else if (actionType === 'toggle_delsync' && keyOrAction && value) {
            await dbConfigPut(keyOrAction, value, env);
            await handleAdminDeleteSyncMenu(chatId, message.message_id, env);
        } else if (actionType === 'edit' && keyOrAction) {
            if (keyOrAction === 'backup_group_id_clear') {
                await dbConfigPut('backup_group_id', '', env); 
                await handleAdminBackupConfigMenu(chatId, message.message_id, env);
                return;
            }
            if (keyOrAction === 'authorized_admins_clear') {
                await dbConfigPut('authorized_admins', '[]', env); 
                await handleAdminAuthorizedConfigMenu(chatId, message.message_id, env);
                return;
            }
            await dbAdminStatePut(chatId, JSON.stringify({ action: 'awaiting_input', key: keyOrAction }), env);
            let prompt = `请发送新的 <code>${escapeHtml(keyOrAction)}</code> 值：`;
            let cancelBack = "config:menu";
            if (keyOrAction === 'welcome_msg') { prompt = "请发送<b>新的欢迎消息</b>："; cancelBack = "config:menu:base"; }
            else if (keyOrAction === 'verif_q') { prompt = "请发送<b>新的验证问题</b>："; cancelBack = "config:menu:base"; }
            else if (keyOrAction === 'verif_a') { prompt = "请发送你需要设置的答案..."; cancelBack = "config:menu:base"; }
            else if (keyOrAction === 'block_threshold') { prompt = "请发送<b>新的屏蔽次数阈值 (数字)</b>："; cancelBack = "config:menu:keyword"; }
            else if (keyOrAction === 'backup_group_id') { prompt = "请发送<b>新的备份群组 ID</b>..."; cancelBack = "config:menu:backup"; }
            else if (keyOrAction === 'authorized_admins') { prompt = "请发送<b>新的协管员 ID 列表</b>..."; cancelBack = "config:menu:authorized"; }
            else if (keyOrAction === 'delete_reaction_emojis') { prompt = "请发送<b>触发双向撤回的表情列表</b>（多个用逗号分隔，例如 <code>👎,💩</code>）："; cancelBack = "config:menu:delsync"; }
            const cancelBtn = { inline_keyboard: [[{ text: "❌ 取消编辑", callback_data: cancelBack }]] };
            await telegramApi(env.BOT_TOKEN, "editMessageText", { chat_id: chatId, message_id: message.message_id, text: `${prompt}\n\n发送 <code>/cancel</code> 或点击下方按钮取消。`, parse_mode: "HTML", reply_markup: cancelBtn, });
        } else if (actionType === 'add' && keyOrAction) {
            const newKey = keyOrAction + '_add';
            await dbAdminStatePut(chatId, JSON.stringify({ action: 'awaiting_input', key: newKey }), env);
            let prompt = "";
            let cancelBack = "";
            if (keyOrAction === 'keyword_responses') { prompt = "请发送**新的自动回复规则**..."; cancelBack = "config:menu:autoreply"; } 
            else if (keyOrAction === 'block_keywords') { prompt = "请发送**新的屏蔽关键词表达式**..."; cancelBack = "config:menu:keyword"; }
            const cancelBtn = { inline_keyboard: [[{ text: "❌ 取消添加", callback_data: cancelBack }]] };
            await telegramApi(env.BOT_TOKEN, "editMessageText", { chat_id: chatId, message_id: message.message_id, text: `${prompt}\n\n发送 \`/cancel\` 或点击下方按钮取消。`, parse_mode: "HTML", reply_markup: cancelBtn, });
        } else if (actionType === 'list' && keyOrAction) {
            await handleAdminRuleList(chatId, message.message_id, env, keyOrAction);
        } else if (actionType === 'delete' && keyOrAction && value) {
            await handleAdminRuleDelete(chatId, message.message_id, env, keyOrAction, value);
        }
        return;
    } 
  
    // 3. 屏蔽/静音/置顶 操作处理
    if (message.chat.id.toString() !== env.ADMIN_GROUP_ID) {
        return;
    }
  
    const [action, targetUserId] = data.split(':');
    const currentTopicId = message.message_thread_id ? message.message_thread_id.toString() : null;
  
    // 获取用户当前数据
    let user = await dbUserGetOrCreate(targetUserId, env);
    
    // --- [⭐️ 自动关联逻辑修复] ---
    // 1. 关联私聊话题卡片 ID
    if (user.topic_id === currentTopicId && !user.info_card_message_id) {
        await dbUserUpdate(targetUserId, { info_card_message_id: message.message_id.toString() }, env);
        user.info_card_message_id = message.message_id.toString();
    }
    
    // 2. 关联屏蔽名单日志 ID
    const blockLogTopicId = await dbConfigGet('user_block_log_topic_id', env);
    if (blockLogTopicId === currentTopicId && !user.block_log_message_id) {
        await dbUserUpdate(targetUserId, { block_log_message_id: message.message_id.toString() }, env);
        user.block_log_message_id = message.message_id.toString();
    }
  
    // 3. [⭐️ 新增] 关联资料卡汇总日志 ID
    const profileLogTopicId = await dbConfigGet('user_profile_log_topic_id', env);
    if (profileLogTopicId === currentTopicId && !user.profile_log_message_id) {
         await dbUserUpdate(targetUserId, { profile_log_message_id: message.message_id.toString() }, env);
         user.profile_log_message_id = message.message_id.toString();
    }
  
    // --- 统一处理 Block 和 Mute 逻辑 ---
    if (['block', 'unblock', 'mute', 'unmute'].includes(action)) {
        const isBlockAction = action === 'block' || action === 'unblock';
        const isMuteAction = action === 'mute' || action === 'unmute';
        const newState = (action === 'block' || action === 'mute'); 
  
        try {
            // A. 更新数据库
            const updateData = isBlockAction ? { is_blocked: newState } : { is_muted: newState };
            await dbUserUpdate(targetUserId, updateData, env);
  
            // B. 重新获取最新用户数据
            user = await dbUserGetOrCreate(targetUserId, env);
            const userName = user.user_info?.name || targetUserId;
  
            // C. 生成新的按钮
            const newMarkup = getInfoCardButtons(targetUserId, user.is_blocked, user.is_muted);
  
            // D. 智能保留 "跳转到会话" 按钮 (针对当前点击的消息)
            const preserveJumpLink = (originalMarkup) => {
                  let updated = JSON.parse(JSON.stringify(newMarkup));
                  if (originalMarkup && originalMarkup.inline_keyboard) {
                      const lastRow = originalMarkup.inline_keyboard[originalMarkup.inline_keyboard.length - 1];
                      if (lastRow && lastRow[0] && lastRow[0].url && lastRow[0].url.includes('t.me/c/')) {
                          updated.inline_keyboard.push(lastRow); 
                      }
                  }
                  return updated;
            };
  
            // E. 更新【当前点击】的这条消息
            await telegramApi(env.BOT_TOKEN, "editMessageReplyMarkup", {
                chat_id: message.chat.id,
                message_id: message.message_id,
                reply_markup: preserveJumpLink(message.reply_markup),
            });
  
            // F. 发送 Toast 通知
            let toastText = "";
            if (isBlockAction) toastText = newState ? "🚫 已屏蔽该用户" : "✅ 已解除屏蔽";
            else if (isMuteAction) toastText = newState ? "🔕 已静音通知" : "🔔 已恢复通知";
  
            await telegramApi(env.BOT_TOKEN, "answerCallbackQuery", { 
                callback_query_id: callbackQuery.id, 
                text: toastText, 
                show_alert: false 
            });
  
            // G. 同步到屏蔽/静音名单 (Block Log)
            await syncToBlockLog(targetUserId, user, user.is_blocked, user.is_muted, env);
  
            // H. 同步：私聊话题资料卡 (info_card)
            if (user.info_card_message_id && message.message_id.toString() !== user.info_card_message_id) {
                try {
                    // 私聊资料卡通常没有跳转链接，直接用标准按钮
                    await telegramApi(env.BOT_TOKEN, "editMessageReplyMarkup", {
                        chat_id: env.ADMIN_GROUP_ID,
                        message_id: user.info_card_message_id,
                        reply_markup: newMarkup, 
                    });
                } catch (e) { console.warn("同步私聊资料卡失败:", e.message); }
            }
  
            // I. [⭐️ 新增] 同步：资料卡汇总 (Profile Log)
            if (user.profile_log_message_id && message.message_id.toString() !== user.profile_log_message_id) {
                 try {
                     // 资料卡汇总通常有跳转链接，需要构造带链接的按钮
                     const cleanGroupId = env.ADMIN_GROUP_ID.toString().replace(/^-100/, '');
                     const jumpUrl = `https://t.me/c/${cleanGroupId}/${user.topic_id}`;
                     const logMarkup = JSON.parse(JSON.stringify(newMarkup));
                     logMarkup.inline_keyboard.push([{ text: "💬 跳转到会话窗口", url: jumpUrl }]);
                     
                     await telegramApi(env.BOT_TOKEN, "editMessageReplyMarkup", {
                         chat_id: env.ADMIN_GROUP_ID,
                         message_id: user.profile_log_message_id,
                         reply_markup: logMarkup,
                     });
                 } catch (e) { console.warn("同步资料卡汇总失败:", e.message); }
            }
            
            // J. 如果是在用户话题内操作 Block，发一条文本提示
            if (isBlockAction && currentTopicId && currentTopicId === user.topic_id) {
                const confirmation = newState 
                    ? `❌ **用户 [${userName}] 已被屏蔽。**`
                    : `✅ **用户 [${userName}] 已解除屏蔽。**`;
                await telegramApi(env.BOT_TOKEN, "sendMessage", {
                    chat_id: message.chat.id,
                    text: confirmation,
                    message_thread_id: currentTopicId, 
                    parse_mode: "Markdown",
                });
            }
  
        } catch (e) {
            console.error(`处理 ${action} 操作失败:`, e.message);
            await telegramApi(env.BOT_TOKEN, "answerCallbackQuery", { callback_query_id: callbackQuery.id, text: "❌ 操作失败，请重试。", show_alert: true });
        }
    }
    // 4. 置顶操作
    else if (action === 'pin_card') {
        try {
            await telegramApi(env.BOT_TOKEN, "pinChatMessage", {
                chat_id: message.chat.id,
                message_id: message.message_id,
                message_thread_id: currentTopicId,
                disable_notification: true,
            });
            
            // 自动关联 ID (根据当前所在话题判断是哪种卡片)
            if (currentTopicId === user.topic_id) {
                 await dbUserUpdate(targetUserId, { info_card_message_id: message.message_id.toString() }, env);
            } else if (currentTopicId === await dbConfigGet('user_profile_log_topic_id', env)) {
                 await dbUserUpdate(targetUserId, { profile_log_message_id: message.message_id.toString() }, env);
            }
            
            await telegramApi(env.BOT_TOKEN, "answerCallbackQuery", { 
                callback_query_id: callbackQuery.id, 
                text: "✅ 已置顶该资料卡。", 
                show_alert: false 
            });
        } catch (e) {
            await telegramApi(env.BOT_TOKEN, "answerCallbackQuery", { 
                callback_query_id: callbackQuery.id, 
                text: `❌ 置顶失败: ${e.message}`, 
                show_alert: true 
            });
        }
    }
  }
