// A team's name: 6 to 50 characters once the spaces at each end are removed.
export const TEAM_NAME_MIN = 6;
export const TEAM_NAME_MAX = 50;
export const TEAM_NAME_MESSAGE = `Team name must be ${TEAM_NAME_MIN} to ${TEAM_NAME_MAX} characters.`;

/** The trimmed name if it is a string of allowed length, otherwise null. */
export function validTeamName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const name = value.trim();
  return name.length >= TEAM_NAME_MIN && name.length <= TEAM_NAME_MAX ? name : null;
}
