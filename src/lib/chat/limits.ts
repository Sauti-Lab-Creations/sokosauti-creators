// A chat message's longest body, shared by sendMessage's schema and the conversation's textarea, so
// the box never accepts a message the server refuses (user-safe-errors C41: a refusal there read
// as zod's list of issues).
export const MAX_MESSAGE_LENGTH = 2000;
