/** Copying from the room menu, loaded with it to keep the main script within the first TCP window. */
export async function copyText(button: HTMLElement, text: string, done: string) {
    try {
        await navigator.clipboard.writeText(text);
        button.textContent = done;
    } catch {
        // A textarea keeps the line breaks of the agent prompt.
        const input = document.createElement(text.includes('\n') ? 'textarea' : 'input');
        input.value = text;
        input.readOnly = true;
        input.setAttribute('aria-label', 'Текст для копирования');
        button.replaceWith(input);
        input.select();
    }
}

/** Prompt for an AI agent. The link is always a web page: agents cannot open a Telegram Mini App. */
export const agentPrompt = (
    origin: string,
    room: string
) => `Сыграй со мной в Basic Tactics — пошаговую тактическую дуэль в браузере.

1. Прочитай правила и тактику:
${origin}/agent.txt
2. Открой комнату и не закрывай страницу до конца партии:
${origin}/?room=${room}
Нужен браузер с JavaScript. Если мы на одном компьютере, используй отдельный профиль браузера, иначе ты займёшь моё место.
3. Получи состояние партии: вызови инструмент tactics_state или, если WebMCP недоступен, выполни на странице window.basicTactics.state(). Твою сторону показывает mySide.
4. Когда status равен "ready", выбери действие из legal и отправь его через tactics_play или await window.basicTactics.play(action). Сначала высади бойцов и подтверди готовность, затем начнётся бой. При других значениях status подожди и снова запроси состояние.
5. Играй сам, пока status не станет "finished", затем сообщи мне итог.`;
