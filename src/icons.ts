const paths = {
    deploy: 'M6 1h4v6h4l-6 6-6-6h4z M1 13h3v1h8v-1h3v3H1z',
    ready: 'M1 8l2-2 4 4 7-8 2 2-9 11z',
    burst: 'M7 0h2v4h2V3h2V2h1v2h-1v2h-1v1h4v2h-4v2h1v1h1v2h-2v-1h-2v-1H9v4H7v-4H5v1H4v1H2v-2h1v-2h1V9H0V7h4V5H3V4H2V2h2v1h2v1h1z',
    ring: 'M5 0h6v1h2v2h2v2h1v6h-1v2h-2v2h-2v1H5v-1H3v-2H1v-2H0V5h1V3h2V1h2z M5 1v1H3v2H2v1H1v6h1v1h1v2h2v1h6v-1h2v-2h1v-1h1V5h-1V4h-1V2h-2V1z',
    lock: 'M0 0h6v2H2v4H0z M10 0h6v6h-2V2h-4z M0 10h2v4h4v2H0z M14 10h2v6h-6v-2h4z M7 5h2v2h2v2H9v2H7V9H5V7h2z',
    plus: 'M6 1h4v5h5v4h-5v5H6v-5H1V6h5z',
    slash: 'M0 16v-3h2v-2h2V9h2V7h2V5h2V4h2V2h2V1h2v2h-1v2h-2v2h-2v2H9v2H7v2H5v1H3v2z',
    journal: 'M3 1h11v14H3v-2H1v-2h2V9H1V7h2V5H1V3h2z M5 3v10h7V3z M6 5h5v1H6z M6 8h5v1H6z M6 11h3v1H6z',
    sound: 'M1 6h3V5h2V3h2v10H6v-2H4v-1H1z M10 5h1v1h1v4h-1v1h-1z M12 2h1v1h1v2h1v6h-1v2h-1v1h-1v-2h1V4h-1z',
    mute: 'M1 6h3V5h2V3h2v10H6v-2H4v-1H1z M10 5h1v1h1v1h1V6h1V5h1v2h-1v2h1v2h-1v-1h-1V9h-1v1h-1v1h-1V9h1V7h-1z',
    help: 'M5 1h6v1h2v2h1v3h-1v1h-2v1H9v2H6V8h1V7h2V6h2V4h-1V3H6v1H5v2H2V3h1V2h2z M6 13h3v2H6z',
    reset: 'M5 2h6v1h2v2h1v6h-1v2h-2v1H5v-1H3v-2H2V9h2v2h2v1h4v-1h2V5h-2V4H6v1H5v1h2v1H1V1h1v2h3z',
    online: 'M3 2h4v1h1v4H7v1H3V7H2V3h1z M2 9h6v1h1v1h1v3H0v-3h1v-1h1z M10 3h3v1h1v3h-1v1h-3z M10 9h4v1h1v1h1v3h-5v-4h-1z',
    move: 'M4 1h7v7h2v1h2v3H2v-2h1V7h1z M2 13h13v2H2z M0 3h3v1H0z M0 6h2v1H0z',
    attack: 'M7 0h2v2h2v1h2v2h1v2h2v2h-2v2h-1v2h-2v1H9v2H7v-2H5v-1H3v-2H2V9H0V7h2V5h1V3h2V2h2z M6 4v1H5v1H4v4h1v1h1v1h4v-1h1v-1h1V6h-1V5h-1V4z M7 7h2v2H7z',
    skill: 'M8 0h6l-4 6h4L4 16l2-7H2z',
    end: 'M1 2h3l5 6-5 6H1l5-6z M8 2h3l5 6-5 6H8l5-6z',
    heart: 'M2 2h4v1h1v1h2V3h1V2h4v1h1v1h1v5h-1v1h-1v1h-1v1h-1v1h-2v1H9v1H7v-1H6v-1H4v-1H3v-1H2v-1H1V9H0V4h1V3h1z',
    flag: 'M2 1h2v1h6v1h5v7h-5V9H4v6H2z',
    close: 'M2 3l1-1 5 5 5-5 1 1-5 5 5 5-1 1-5-5-5 5-1-1 5-5z'
};
export const icon = (name: keyof typeof paths) =>
    `<svg aria-hidden="true" viewBox="0 0 16 16"><path fill="currentColor" fill-rule="evenodd" d="${paths[name]}"/></svg>`;
