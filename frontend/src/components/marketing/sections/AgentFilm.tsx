'use client';

import { AGENT_FILM_CHAPTERS, AGENT_FILM_SRC } from '../config';
import { useMkt } from '../context';
import { IMG } from '../crops';
import FilmPlayer, { type FilmKeys } from './FilmPlayer';

const KEYS: FilmKeys = {
  title: 'empFilmTitle',
  lead: 'empFilmLead',
  play: 'agentFilmPlay',
  duration: 'agentFilmDuration',
  desc: 'agentFilmDesc',
  chaptersLabel: 'agentFilmChaptersLabel',
};

/** "Watch it work" (#agent-film): the AI Agent film, retitled for the AI-employee page (spec §3 item 7). */
export default function AgentFilm() {
  const { agentFilm } = useMkt();
  return (
    <FilmPlayer
      id="agent-film"
      className="mkt-film--agent"
      src={AGENT_FILM_SRC}
      poster={IMG.agentFilmPoster}
      chapters={AGENT_FILM_CHAPTERS}
      keys={KEYS}
      handle={agentFilm}
    />
  );
}
