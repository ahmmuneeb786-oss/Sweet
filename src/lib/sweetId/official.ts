// The official Sweet account (security messages only). Must match the
// migration 20261117140000_sweet_id_candy_match.sql and the sweet-id function.
export const OFFICIAL_ID = '00000000-0000-4000-8000-00000000c0de';
export const OFFICIAL_NAME = 'Sweet';

export const isOfficialChatId = (chatId: string | null | undefined) => !!chatId && chatId.startsWith('sweet-official-');
export const isOfficialUser = (userId: string | null | undefined) => userId === OFFICIAL_ID;
