import type { Bot } from "grammy";
import { findRoomByChat } from "../../services/rooms";
import { recordWordUses } from "../../services/word-uses";
import type { BotContext, Deps } from "../context";

/** Молча учитываем слова из переписки для личного итога недели. */
export function registerSpotted(bot: Bot<BotContext>, deps: Deps): void {
  bot.on("message", async (ctx, next) => {
    const m = ctx.message;
    const text = m.text ?? m.caption;
    if (m.chat.type !== "private" && text && !text.startsWith("/") && !m.forward_origin) {
      const room = ctx.groupRoom === undefined ? await findRoomByChat(deps.db, m.chat.id) : ctx.groupRoom;
      if (room) {
        await recordWordUses(deps.db, { roomId: room.id, userId: ctx.user.id, text, now: deps.now() });
      }
    }
    await next();
  });
}
