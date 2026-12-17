import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, statSync, symlinkSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { prisma } from "../db.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEMO_ROOT = path.resolve(__dirname, "../../../media/demo");
const DEMO_CLIP = path.join(DEMO_ROOT, "demo-clip.mp4");

function ensureDemoClip(): string {
  if (!existsSync(DEMO_ROOT)) {
    mkdirSync(DEMO_ROOT, { recursive: true });
  }
  if (!existsSync(DEMO_CLIP) || statSync(DEMO_CLIP).size < 4096) {
    spawnSync(
      "ffmpeg",
      [
        "-y",
        "-f",
        "lavfi",
        "-i",
        "color=c=#0d1018:s=1280x720:d=15:r=24",
        "-f",
        "lavfi",
        "-i",
        "anullsrc=r=44100:cl=stereo",
        "-t",
        "15",
        "-c:v",
        "libx264",
        "-preset",
        "ultrafast",
        "-pix_fmt",
        "yuv420p",
        "-movflags",
        "+faststart",
        "-c:a",
        "aac",
        "-b:a",
        "64k",
        DEMO_CLIP,
      ],
      { stdio: "ignore" },
    );
  }
  return DEMO_CLIP;
}

function ensureDemoFile(dir: string, filename: string, clipPath: string): string {
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  const target = path.join(dir, filename);
  if (!existsSync(target)) {
    try {
      symlinkSync(clipPath, target);
    } catch {
      copyFileSync(clipPath, target);
    }
  }
  return target;
}

interface DemoMovieSpec {
  slug: string;
  title: string;
  imdbId: string;
  year: number;
  rating: number;
  durationSec: number;
  genre: string;
  overview: string;
  credits: string;
  cast: Array<{ name: string; character: string }>;
  backdropUrl?: string;
}

const DEMO_MOVIES: DemoMovieSpec[] = [
  {
    slug: "the-matrix",
    title: "The Matrix",
    imdbId: "tt0133093",
    year: 1999,
    rating: 8.7,
    durationSec: 8160,
    genre: "Action, Sci-Fi",
    overview:
      "Ein Programmierer entdeckt, dass die Realität, in der er lebt, eine ausgeklügelte Simulation intelligenter Maschinen ist — und schließt sich dem Widerstand an.",
    credits: "Regie: Lana Wachowski, Lilly Wachowski",
    cast: [
      { name: "Keanu Reeves", character: "Neo" },
      { name: "Laurence Fishburne", character: "Morpheus" },
      { name: "Carrie-Anne Moss", character: "Trinity" },
      { name: "Hugo Weaving", character: "Agent Smith" },
    ],
    backdropUrl: "https://image.tmdb.org/t/p/w1280/icmmSD4vTTDKOq2vvdulafOGw93.jpg",
  },
  {
    slug: "blade-runner",
    title: "Blade Runner",
    imdbId: "tt0083658",
    year: 1982,
    rating: 8.1,
    durationSec: 7020,
    genre: "Sci-Fi, Thriller, Drama",
    overview:
      "Im regendurchtränkten Los Angeles der Zukunft jagt Ex-Cop Rick Deckard vier entflohene Replikanten, die auf der Suche nach ihrem Schöpfer sind.",
    credits: "Regie: Ridley Scott",
    cast: [
      { name: "Harrison Ford", character: "Rick Deckard" },
      { name: "Rutger Hauer", character: "Roy Batty" },
      { name: "Sean Young", character: "Rachael" },
      { name: "Edward James Olmos", character: "Gaff" },
    ],
    backdropUrl: "https://image.tmdb.org/t/p/w1280/qr7dUqleMRd0VgollazbmyP9XjI.jpg",
  },
  {
    slug: "the-dark-knight",
    title: "The Dark Knight",
    imdbId: "tt0468569",
    year: 2008,
    rating: 9.0,
    durationSec: 9120,
    genre: "Action, Thriller, Drama",
    overview:
      "Als ein genialer Anarchist namens Joker Gotham City ins Chaos stürzt, stellt er Batman vor die größte moralische und psychologische Prüfung seines Lebens.",
    credits: "Regie: Christopher Nolan",
    cast: [
      { name: "Christian Bale", character: "Bruce Wayne" },
      { name: "Heath Ledger", character: "Joker" },
      { name: "Aaron Eckhart", character: "Harvey Dent" },
      { name: "Gary Oldman", character: "James Gordon" },
    ],
    backdropUrl: "https://image.tmdb.org/t/p/w1280/dqK9Hag1054tghRQSqLSfrkvQnA.jpg",
  },
  {
    slug: "interstellar",
    title: "Interstellar",
    imdbId: "tt0816692",
    year: 2014,
    rating: 8.7,
    durationSec: 10140,
    genre: "Sci-Fi, Abenteuer, Drama",
    overview:
      "Um die Menschheit vor dem Aussterben zu bewahren, reist ein Team aus Entdeckern durch ein neu entdecktes Wurmloch in ferne Galaxien.",
    credits: "Regie: Christopher Nolan",
    cast: [
      { name: "Matthew McConaughey", character: "Cooper" },
      { name: "Anne Hathaway", character: "Brand" },
      { name: "Jessica Chastain", character: "Murph" },
      { name: "Michael Caine", character: "Professor Brand" },
    ],
    backdropUrl: "https://image.tmdb.org/t/p/w1280/xJHokMbljvjADYdit5fK5VQsXEG.jpg",
  },
  {
    slug: "inception",
    title: "Inception",
    imdbId: "tt1375666",
    year: 2010,
    rating: 8.8,
    durationSec: 8880,
    genre: "Action, Sci-Fi, Thriller",
    overview:
      "Ein Spezialist für Unternehmensspionage im Unterbewusstsein erhält einen unmöglichen Auftrag: Statt eine Idee zu stehlen, soll er eine einpflanzen.",
    credits: "Regie: Christopher Nolan",
    cast: [
      { name: "Leonardo DiCaprio", character: "Dom Cobb" },
      { name: "Joseph Gordon-Levitt", character: "Arthur" },
      { name: "Elliot Page", character: "Ariadne" },
      { name: "Tom Hardy", character: "Eames" },
    ],
    backdropUrl: "https://image.tmdb.org/t/p/w1280/8ZTVqvKDQ8emSGUEMjsS4yHAwrp.jpg",
  },
  {
    slug: "dune",
    title: "Dune",
    imdbId: "tt1160419",
    year: 2021,
    rating: 8.0,
    durationSec: 9300,
    genre: "Sci-Fi, Abenteuer, Drama",
    overview:
      "Der junge Paul Atreides muss auf dem gefährlichsten Wüstenplaneten des Universums die Zukunft seiner Familie und seines Volkes sichern.",
    credits: "Regie: Denis Villeneuve",
    cast: [
      { name: "Timothée Chalamet", character: "Paul Atreides" },
      { name: "Rebecca Ferguson", character: "Lady Jessica" },
      { name: "Oscar Isaac", character: "Leto Atreides" },
      { name: "Zendaya", character: "Chani" },
    ],
    backdropUrl: "https://image.tmdb.org/t/p/w1280/jYEW5xZkZk2WTrdbMGAPFuBqbDc.jpg",
  },
  {
    slug: "mad-max-fury-road",
    title: "Mad Max: Fury Road",
    imdbId: "tt1392190",
    year: 2015,
    rating: 8.1,
    durationSec: 7200,
    genre: "Action, Abenteuer, Thriller",
    overview:
      "In einer postapokalyptischen Wüstenwelt schließt sich der Einzelgänger Max einer Rebellin an, um auf einer wahnwitzigen Flucht einem Tyrannen zu entkommen.",
    credits: "Regie: George Miller",
    cast: [
      { name: "Tom Hardy", character: "Max Rockatansky" },
      { name: "Charlize Theron", character: "Imperator Furiosa" },
      { name: "Nicholas Hoult", character: "Nux" },
    ],
    backdropUrl: "https://image.tmdb.org/t/p/w1280/gqrnQA6Xppdl8vIb2eJc58VC1tW.jpg",
  },
];

interface DemoShowSpec {
  slug: string;
  showName: string;
  imdbId: string;
  year: number;
  rating: number;
  genre: string;
  credits: string;
  cast: Array<{ name: string; character: string }>;
  backdropUrl?: string;
  episodes: Array<{ season: number; ep: number; durationSec: number; title: string; summary: string }>;
}

const DEMO_SHOWS: DemoShowSpec[] = [
  {
    slug: "stranger-things",
    showName: "Stranger Things",
    imdbId: "tt4574334",
    year: 2016,
    rating: 8.7,
    genre: "Drama, Horror, Sci-Fi",
    credits: "Von: Matt Duffer, Ross Duffer",
    cast: [
      { name: "Millie Bobby Brown", character: "Elf" },
      { name: "Finn Wolfhard", character: "Mike Wheeler" },
      { name: "Winona Ryder", character: "Joyce Byers" },
      { name: "David Harbour", character: "Jim Hopper" },
    ],
    backdropUrl: "https://image.tmdb.org/t/p/w1280/56v2KjBlU4XaOv9rVYEQypROD7P.jpg",
    episodes: [
      {
        season: 1,
        ep: 1,
        durationSec: 2940,
        title: "Das Verschwinden des Will Byers",
        summary: "Auf dem Heimweg begegnet der junge Will etwas Unheimlichem. In einem nahegelegenen Regierungslabor gerät ein Experiment außer Kontrolle.",
      },
      {
        season: 1,
        ep: 2,
        durationSec: 3360,
        title: "Die Verrückte auf der Maple Street",
        summary: "Lucas, Mike und Dustin versuchen, mit dem Mädchen zu sprechen, das sie im Wald gefunden haben. Hopper befragt eine aufgelöste Joyce.",
      },
      {
        season: 1,
        ep: 3,
        durationSec: 3120,
        title: "Grausame Weihnachtszeit",
        summary: "Nancy sorgt sich um Barb und entdeckt etwas Erschreckendes. Joyce glaubt, Will versuche über die Lichterketten mit ihr zu sprechen.",
      },
      {
        season: 2,
        ep: 1,
        durationSec: 2880,
        title: "MADMAX",
        summary: "Kurz vor Halloween sorgt eine neue Schülerin in der Spielhalle für Aufsehen, während Will von verstörenden Visionen heimgesucht wird.",
      },
      {
        season: 2,
        ep: 2,
        durationSec: 3360,
        title: "Süßes oder Saures, Freak",
        summary: "Nach Wills schrecklicher Vision an Halloween prüft Mike, ob Elf noch irgendwo da draußen ist, während Hopper seltsamen Spuren auf den Feldern nachgeht.",
      },
    ],
  },
  {
    slug: "dark",
    showName: "Dark",
    imdbId: "tt5753856",
    year: 2017,
    rating: 8.7,
    genre: "Drama, Mystery, Thriller",
    credits: "Von: Baran bo Odar, Jantje Friese",
    cast: [
      { name: "Louis Hofmann", character: "Jonas Kahnwald" },
      { name: "Lisa Vicari", character: "Martha Nielsen" },
      { name: "Oliver Masucci", character: "Ulrich Nielsen" },
      { name: "Karoline Eichhorn", character: "Charlotte Doppler" },
    ],
    backdropUrl: "https://image.tmdb.org/t/p/w1280/75HgaphatW0PDI3XIHQWZUpbhn6.jpg",
    episodes: [
      {
        season: 1,
        ep: 1,
        durationSec: 3120,
        title: "Geheimnisse",
        summary: "2019: Das Verschwinden eines Jungen versetzt die Kleinstadt Winden in Angst und reißt alte Geheimnisse zwischen vier Familien auf.",
      },
      {
        season: 1,
        ep: 2,
        durationSec: 2700,
        title: "Lügen",
        summary: "Eine grausame Entdeckung im Wald zwingt die Polizei zu neuen Ermittlungen, während ein Fremder im örtlichen Hotel eincheckt.",
      },
      {
        season: 1,
        ep: 3,
        durationSec: 2760,
        title: "Gestern und heute",
        summary: "1986: Mads' Bruder Ulrich vermisst seinen jüngeren Bruder schon seit Wochen, während im Kraftwerk merkwürdige Vorfälle verschwiegen werden.",
      },
      {
        season: 2,
        ep: 1,
        durationSec: 3240,
        title: "Anfänge und Enden",
        summary: "Sechs Monate nach den Ereignissen kämpft Winden mit den Folgen, während Jonas in einer zerstörten Zukunft nach einem Weg zurück sucht.",
      },
      {
        season: 2,
        ep: 2,
        durationSec: 3300,
        title: "Dunkle Materie",
        summary: "Clausen und Charlotte verhören Regina. Der Fremde führt Hannah in die Vergangenheit, und Jonas entdeckt die Wahrheit über das Gottesteilchen.",
      },
    ],
  },
  {
    slug: "cowboy-bebop",
    showName: "Cowboy Bebop",
    imdbId: "tt0213338",
    year: 1998,
    rating: 8.9,
    genre: "Animation, Action, Sci-Fi",
    credits: "Regie: Shinichirō Watanabe",
    cast: [
      { name: "Kōichi Yamadera", character: "Spike Spiegel" },
      { name: "Unshō Ishizuka", character: "Jet Black" },
      { name: "Megumi Hayashibara", character: "Faye Valentine" },
    ],
    episodes: [
      {
        season: 1,
        ep: 1,
        durationSec: 1500,
        title: "Asteroid Blues",
        summary: "Auf dem Asteroiden Tijuana jagen die Kopfgeldjäger Spike Spiegel und Jet Black einen Gangster, der mit der gefährlichen Droge Red Eye flieht.",
      },
      {
        season: 1,
        ep: 2,
        durationSec: 1500,
        title: "Stray Dog Strut",
        summary: "Auf dem Mars versuchen Spike und Jet, einen Dieb zu schnappen, der einen außergewöhnlich intelligenten Corgi aus einem Labor gestohlen hat.",
      },
      {
        season: 1,
        ep: 3,
        durationSec: 1500,
        title: "Honky Tonk Women",
        summary: "In einer Raumstation-Spielbank kreuzen sich die Wege der Bebop-Crew mit der trickreichen Spielerin Faye Valentine.",
      },
    ],
  },
];

/**
 * Seeds a clean, immediately playable demo catalog (movies + multi-season series)
 * ONLY when the database has zero MediaItems so fresh preview environments are
 * populated while real user libraries are never overwritten.
 */
export async function seedDefaults(): Promise<void> {
  if (process.env.DISABLE_DEMO_SEED === "true") return;

  const existingItems = await prisma.mediaItem.count();
  if (existingItems > 0) return;

  const clipPath = ensureDemoClip();
  const clipSize = existsSync(clipPath) ? BigInt(statSync(clipPath).size) : BigInt(0);

  const moviesDir = path.join(DEMO_ROOT, "movies");
  const showsDir = path.join(DEMO_ROOT, "shows");

  const moviesLib = await prisma.library.upsert({
    where: { path: moviesDir },
    update: {},
    create: {
      name: "Filme",
      path: moviesDir,
      type: "MOVIES",
    },
  });

  const showsLib = await prisma.library.upsert({
    where: { path: showsDir },
    update: {},
    create: {
      name: "Serien",
      path: showsDir,
      type: "SHOWS",
    },
  });

  const seededBySlug = new Map<string, string>();
  const now = Date.now();

  for (let i = 0; i < DEMO_MOVIES.length; i++) {
    const m = DEMO_MOVIES[i];
    const filePath = ensureDemoFile(moviesDir, `${m.slug}.mp4`, clipPath);
    const item = await prisma.mediaItem.upsert({
      where: { filePath },
      update: {},
      create: {
        libraryId: moviesLib.id,
        title: m.title,
        cleanTitle: m.title,
        filePath,
        durationSec: m.durationSec,
        container: "mp4",
        videoCodec: "h264",
        audioCodec: "aac",
        width: 1920,
        height: 1080,
        sizeBytes: clipSize,
        genre: m.genre,
        overview: m.overview,
        credits: m.credits,
        castJson: JSON.stringify(m.cast),
        imdbId: m.imdbId,
        year: m.year,
        rating: m.rating,
        logoUrl: `https://images.metahub.space/logo/medium/${m.imdbId}/img`,
        backdropUrl: m.backdropUrl ?? `https://images.metahub.space/background/medium/${m.imdbId}/img`,
        posterUrl: `https://images.metahub.space/poster/medium/${m.imdbId}/img`,
        enrichedAt: new Date(now - i * 60_000),
        addedAt: new Date(now - i * 60_000),
      },
    });
    seededBySlug.set(m.slug, item.id);
  }

  for (let sIdx = 0; sIdx < DEMO_SHOWS.length; sIdx++) {
    const show = DEMO_SHOWS[sIdx];
    const bg = show.backdropUrl ?? `https://images.metahub.space/background/medium/${show.imdbId}/img`;
    const logo = `https://images.metahub.space/logo/medium/${show.imdbId}/img`;
    const poster = `https://images.metahub.space/poster/medium/${show.imdbId}/img`;

    for (let eIdx = 0; eIdx < show.episodes.length; eIdx++) {
      const ep = show.episodes[eIdx];
      const epTag = `S${String(ep.season).padStart(2, "0")}E${String(ep.ep).padStart(2, "0")}`;
      const slugKey = `${show.slug}-${epTag.toLowerCase()}`;
      const filePath = ensureDemoFile(showsDir, `${slugKey}.mp4`, clipPath);
      const item = await prisma.mediaItem.upsert({
        where: { filePath },
        update: {},
        create: {
          libraryId: showsLib.id,
          title: `${show.showName} ${epTag}`,
          cleanTitle: show.showName,
          showName: show.showName,
          seasonNumber: ep.season,
          episodeNumber: ep.ep,
          filePath,
          durationSec: ep.durationSec,
          container: "mp4",
          videoCodec: "h264",
          audioCodec: "aac",
          width: 1920,
          height: 1080,
          sizeBytes: clipSize,
          genre: show.genre,
          overview: `${ep.title} — ${ep.summary}`,
          credits: show.credits,
          castJson: JSON.stringify(show.cast),
          imdbId: show.imdbId,
          year: show.year,
          rating: show.rating,
          logoUrl: logo,
          backdropUrl: bg,
          posterUrl: poster,
          enrichedAt: new Date(now - (10 + sIdx * 10 + eIdx) * 60_000),
          addedAt: new Date(now - (10 + sIdx * 10 + eIdx) * 60_000),
        },
      });
      seededBySlug.set(slugKey, item.id);
    }
  }

  // Seed initial "Weiterschauen" progress for existing profiles so Continue Watching
  // and the Preview Modal progress bar work right out of the box.
  const profiles = await prisma.user.findMany({ where: { isProfile: true }, select: { id: true } });
  const resumeTargets: Array<{ slug: string; positionSec: number }> = [
    { slug: "stranger-things-s01e01", positionSec: 1180 },
    { slug: "dark-s01e01", positionSec: 940 },
    { slug: "blade-runner", positionSec: 2640 },
  ];
  for (const prof of profiles) {
    for (const target of resumeTargets) {
      const mediaItemId = seededBySlug.get(target.slug);
      if (!mediaItemId) continue;
      await prisma.progress
        .upsert({
          where: { userId_mediaItemId: { userId: prof.id, mediaItemId } },
          update: {},
          create: { userId: prof.id, mediaItemId, positionSec: target.positionSec },
        })
        .catch(() => {});
    }
  }
}
