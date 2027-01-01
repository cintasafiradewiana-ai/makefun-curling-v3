// HOUSE OF ICE — commentary desk. Turns engine state into broadcast lines:
// who is counting, how close the shot stone sits, and what the end meant.
import { scoreEnd, distanceToButton, teamToThrow } from './curling-engine.js';

const NAME = { red: 'RED', yellow: 'YELLOW' };

export function commentaryForShot(match, thrownBy) {
  const { team, points, shotStone } = scoreEnd(match.stones);
  if (!team) return `${NAME[thrownBy]} slides through — the house is empty, next stone counts.`;
  const gap = Math.round(distanceToButton(shotStone) * 100);
  if (team === thrownBy && points >= 2) {
    return `${NAME[thrownBy]} is counting ${points}! Shot stone ${gap} cm from the button.`;
  }
  if (team === thrownBy) return `${NAME[thrownBy]} takes shot stone, ${gap} cm out. Pressure on ${NAME[teamToThrow(match)]}.`;
  return `${NAME[team]} still counting ${points} — ${NAME[thrownBy]} could not shift it.`;
}

export function commentaryForEnd(summary, match) {
  if (match.phase === 'finished') {
    return `${NAME[match.winner]} wins the championship ${match.score.red}–${match.score.yellow}!`;
  }
  if (!summary.team) return `End ${summary.end} blanked — ${NAME[match.hammerTeam]} keeps the hammer.`;
  const verb = summary.points >= 3 ? 'a huge' : 'a';
  return `${NAME[summary.team]} scores ${verb} ${summary.points} in end ${summary.end}. `
    + `Hammer passes to ${NAME[match.hammerTeam]}. Score RED ${match.score.red}–${match.score.yellow} YELLOW.`;
}
