import { isObject } from './protocol';

/**
 * Ответ на обновление Telegram, пришедшее на webhook. Метод Bot API передаётся прямо в теле ответа, поэтому серверу
 * не нужен токен бота. Ответ получает только отправитель запроса, поэтому подлинность обновления не проверяется.
 */
export function botReply(update: unknown, app: string | undefined) {
    if (!app || !isObject(update) || !isObject(update.message)) return null;
    const { chat, text } = update.message;
    if (!isObject(chat) || typeof chat.id !== 'number') return null;
    if (typeof text !== 'string' || !/^\/start(?:@\w+)?(?:\s|$)/.test(text)) return null;
    return {
        method: 'sendMessage',
        chat_id: chat.id,
        text: 'Basic Tactics — пошаговая тактическая дуэль: два отряда мехов сражаются за маяк. Играйте вдвоём на одном экране или по сети.',
        reply_markup: { inline_keyboard: [[{ text: 'Играть', url: `https://t.me/${app}?startapp` }]] }
    };
}
