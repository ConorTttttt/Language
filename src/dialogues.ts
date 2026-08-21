/**
 * Dialogues for listening practice.
 *
 * Authored rather than generated. Listening is the one mode where the text has to be
 * right before it is heard: a learner reading a bad sentence spots it and moves on, but
 * a learner *hearing* one has no way to tell a model's slip from Spanish they simply do
 * not know yet, and will happily learn the mistake. The on-device model is also the
 * slowest thing in the app, and waiting half a minute for a dialogue to be written is
 * the opposite of what this mode is for.
 *
 * Everything here is plain data, which is what lets a dialogue also arrive by JSON import
 * from Settings, the same route the vocabulary module already takes — see "Import" below.
 * The player never knows which route a dialogue came from.
 *
 * Authoring notes, learned from hearing these read back:
 *   - Short lines. The synthesiser reads a long sentence in one breathless run, which is
 *     harder than the Spanish in it warrants.
 *   - Write how people speak, not how textbooks do: `¿Cómo que no está disponible?`
 *     teaches more than another `¿Dónde está la biblioteca?`.
 *   - Spell numbers and prices out in words. Android's TTS reads `3,50 €` as "tres coma
 *     cincuenta euros" on a good day and as "tres cincuenta" on a bad one.
 *   - Keep the English a translation, not a gloss. It is read as a check on what was
 *     heard, so it has to say what the Spanish said.
 */

import { getAppSetting, setAppSetting } from './db';

export interface DialogueSpeaker {
  id: string;
  /** Shown against each line in the transcript. */
  name: string;
  /** One phrase placing them in the scene, for the brief before playback starts. */
  role: string;
  /**
   * Voice pitch, for when the automatic assignment gets it wrong.
   *
   * Normally left unset: the player hands each speaker a different installed Spanish
   * voice and only falls back to pitch when the device has just one. Set it for a scene
   * where the automatic choice is actively misleading — a child voiced as low as their
   * grandfather, say.
   */
  pitch?: number;
}

export interface DialogueLine {
  /** A `DialogueSpeaker.id` from the same dialogue. */
  speaker: string;
  es: string;
  en: string;
}

/**
 * One check that the dialogue was understood, not merely heard.
 *
 * Asked and answered in English on purpose. A question in Spanish tests reading as much
 * as listening, and when a learner gets one wrong there is no way to tell which half
 * defeated them — which makes the answer useless as feedback.
 *
 * `answer` indexes `options` as written here; the screen shuffles them before display,
 * so the position in this file carries no meaning.
 */
export interface ComprehensionQuestion {
  question: string;
  options: string[];
  answer: number;
}

export interface Dialogue {
  id: string;
  title: string;
  /** One line on the card describing what the learner will hear. */
  description: string;
  /** Where this takes place, in English, for the card and the pre-listen brief. */
  settingEn: string;
  cefr: 'A1' | 'A2' | 'B1' | 'B2';
  tags: string[];
  speakers: DialogueSpeaker[];
  lines: DialogueLine[];
  questions: ComprehensionQuestion[];
}

export const DIALOGUES: Record<string, Dialogue> = {
  cafe_desayuno: {
    id:          'cafe_desayuno',
    title:       'Breakfast at the Bar',
    description: 'A short order, a price, and a goodbye — the shape of a hundred mornings.',
    settingEn:   'A neighbourhood bar in Madrid, just after eight.',
    cefr:        'A1',
    tags:        ['cafe', 'ordering', 'food', 'numbers', 'survival'],
    speakers: [
      { id: 'camarero', name: 'Miguel', role: 'the waiter, who has been on since six' },
      { id: 'cliente',  name: 'Ana',    role: 'a customer on her way to work' },
    ],
    lines: [
      { speaker: 'camarero', es: 'Buenos días. ¿Qué va a tomar?',              en: 'Good morning. What will you have?' },
      { speaker: 'cliente',  es: 'Buenos días. Un café con leche, por favor.', en: 'Good morning. A coffee with milk, please.' },
      { speaker: 'camarero', es: '¿Y para comer? Tenemos tostadas y churros.', en: 'And to eat? We have toast and churros.' },
      { speaker: 'cliente',  es: 'Una tostada con tomate, gracias.',           en: 'Toast with tomato, thanks.' },
      { speaker: 'camarero', es: 'Muy bien. ¿Algo más?',                       en: 'Very good. Anything else?' },
      { speaker: 'cliente',  es: 'No, nada más. ¿Cuánto es?',                  en: 'No, nothing else. How much is it?' },
      { speaker: 'camarero', es: 'Son tres euros con cincuenta.',              en: 'That comes to three euros fifty.' },
      { speaker: 'cliente',  es: 'Aquí tiene. Muchas gracias.',                en: 'Here you are. Thank you very much.' },
      { speaker: 'camarero', es: 'A usted. ¡Que aproveche!',                   en: 'Thank you. Enjoy your breakfast!' },
    ],
    questions: [
      {
        question: 'What does Ana order to drink?',
        options:  ['An orange juice', 'A coffee with milk', 'A tea', 'Just water'],
        answer:   1,
      },
      {
        question: 'What does she have to eat?',
        options:  ['Churros', 'Nothing', 'Toast with tomato', 'A sandwich'],
        answer:   2,
      },
      {
        question: 'How much does it come to?',
        options:  ['3.50 euros', '13.50 euros', '3.15 euros', '5.30 euros'],
        answer:   0,
      },
    ],
  },

  vecino_nuevo: {
    id:          'vecino_nuevo',
    title:       'The New Neighbour',
    description: 'Two people work out who the other is, on a landing.',
    settingEn:   'The stairwell of a block of flats.',
    cefr:        'A1',
    tags:        ['introductions', 'greetings', 'personal', 'work', 'numbers'],
    speakers: [
      { id: 'lucia',  name: 'Lucía',  role: 'a neighbour from the fourth floor' },
      { id: 'carlos', name: 'Carlos', role: 'someone who moved in on Saturday' },
    ],
    lines: [
      { speaker: 'lucia',  es: '¡Hola! Eres nuevo en el edificio, ¿verdad?',              en: 'Hello! You are new in the building, aren’t you?' },
      { speaker: 'carlos', es: 'Sí, me mudé el sábado. Me llamo Carlos.',                 en: 'Yes, I moved in on Saturday. My name is Carlos.' },
      { speaker: 'lucia',  es: 'Encantada, Carlos. Yo soy Lucía, vivo en el cuarto.',     en: 'Pleased to meet you, Carlos. I am Lucía, I live on the fourth floor.' },
      { speaker: 'carlos', es: '¿En el cuarto? Yo estoy justo debajo, en el tercero.',    en: 'On the fourth? I am right below you, on the third.' },
      { speaker: 'lucia',  es: '¡Somos vecinos entonces! ¿De dónde eres?',                en: 'So we are neighbours! Where are you from?' },
      { speaker: 'carlos', es: 'Soy de Sevilla, pero trabajo aquí desde enero.',          en: 'I am from Seville, but I have been working here since January.' },
      { speaker: 'lucia',  es: '¿Y a qué te dedicas?',                                    en: 'And what do you do?' },
      { speaker: 'carlos', es: 'Soy profesor de música. Doy clases de guitarra.',         en: 'I am a music teacher. I give guitar lessons.' },
      { speaker: 'lucia',  es: '¡Qué bien! Mi hija quiere aprender. Hablamos otro día.',  en: 'How nice! My daughter wants to learn. Let’s talk another day.' },
      { speaker: 'carlos', es: 'Cuando quieras. Hasta luego, Lucía.',                     en: 'Whenever you like. See you later, Lucía.' },
    ],
    questions: [
      {
        question: 'When did Carlos move in?',
        options:  ['In January', 'On Saturday', 'Yesterday', 'Last month'],
        answer:   1,
      },
      {
        question: 'Which floor does Carlos live on?',
        options:  ['The third', 'The fourth', 'The first', 'The fifth'],
        answer:   0,
      },
      {
        question: 'What does Carlos do for a living?',
        options:  ['He sells guitars', 'He is a student', 'He is a music teacher', 'He works in a school office'],
        answer:   2,
      },
    ],
  },

  direcciones_museo: {
    id:          'direcciones_museo',
    title:       'Directions to the Museum',
    description: 'Commands go past fast: coja, siga, gire, salga.',
    settingEn:   'A street corner, tourist map in hand.',
    cefr:        'A2',
    tags:        ['directions', 'city', 'transport', 'survival'],
    speakers: [
      { id: 'emma',  name: 'Emma',  role: 'a visitor with tired feet' },
      { id: 'pilar', name: 'Pilar', role: 'a woman who knows the neighbourhood' },
    ],
    lines: [
      { speaker: 'emma',  es: 'Perdone, ¿sabe cómo llegar al museo del Prado?',        en: 'Excuse me, do you know how to get to the Prado museum?' },
      { speaker: 'pilar', es: 'Sí, claro. ¿Va andando o en metro?',                    en: 'Yes, of course. Are you walking or taking the metro?' },
      { speaker: 'emma',  es: 'Prefiero el metro. Estoy un poco cansada.',             en: 'I would rather take the metro. I am a little tired.' },
      { speaker: 'pilar', es: 'Entonces coja la línea uno hasta Atocha.',              en: 'Then take line one as far as Atocha.' },
      { speaker: 'emma',  es: '¿La línea uno? ¿Y dónde está la estación?',             en: 'Line one? And where is the station?' },
      { speaker: 'pilar', es: 'Siga todo recto y gire a la derecha en el semáforo.',   en: 'Go straight on and turn right at the traffic light.' },
      { speaker: 'emma',  es: 'Todo recto y a la derecha. ¿Está lejos?',               en: 'Straight on and right. Is it far?' },
      { speaker: 'pilar', es: 'Qué va, cinco minutos. Está al lado de la farmacia.',   en: 'Not at all, five minutes. It is next to the pharmacy.' },
      { speaker: 'emma',  es: '¿Y cuando salga en Atocha?',                            en: 'And when I come out at Atocha?' },
      { speaker: 'pilar', es: 'Verá el museo enfrente. No tiene pérdida.',             en: 'You will see the museum opposite. You cannot miss it.' },
      { speaker: 'emma',  es: 'Muchísimas gracias, muy amable.',                       en: 'Thank you so much, that is very kind.' },
      { speaker: 'pilar', es: 'De nada. ¡Que disfrute!',                               en: 'Not at all. Enjoy your visit!' },
    ],
    questions: [
      {
        question: 'Which metro line does Pilar tell her to take?',
        options:  ['Line five', 'Line ten', 'Line one', 'Line two'],
        answer:   2,
      },
      {
        question: 'Where does Emma turn right?',
        options:  ['At the traffic light', 'At the pharmacy', 'At the museum', 'At the station entrance'],
        answer:   0,
      },
      {
        question: 'How far away is the metro station?',
        options:  ['Half an hour', 'Five minutes', 'Two stops', 'Pilar does not say'],
        answer:   1,
      },
    ],
  },

  mercado_fruta: {
    id:          'mercado_fruta',
    title:       'At the Market',
    description: 'Quantities, prices and change, at the speed a stallholder actually talks.',
    settingEn:   'A fruit stall in a covered market.',
    cefr:        'A2',
    tags:        ['shopping', 'food', 'numbers', 'quantities'],
    speakers: [
      { id: 'paco',  name: 'Paco',  role: 'the fruit seller' },
      { id: 'marta', name: 'Marta', role: 'a regular customer' },
    ],
    lines: [
      { speaker: 'paco',  es: '¡Buenas! ¿Quién es la siguiente?',                     en: 'Hello there! Who is next?' },
      { speaker: 'marta', es: 'Yo, gracias. Quería un kilo de naranjas.',             en: 'Me, thanks. I would like a kilo of oranges.' },
      { speaker: 'paco',  es: '¿Para zumo o para comer?',                             en: 'For juice or for eating?' },
      { speaker: 'marta', es: 'Para zumo. ¿Están dulces?',                            en: 'For juice. Are they sweet?' },
      { speaker: 'paco',  es: 'Dulcísimas. Acaban de llegar de Valencia.',            en: 'Extremely sweet. They have just come in from Valencia.' },
      { speaker: 'marta', es: 'Perfecto. Póngame dos kilos entonces.',                en: 'Perfect. Give me two kilos then.' },
      { speaker: 'paco',  es: 'Marchando. ¿Alguna cosita más?',                       en: 'Coming right up. Anything else at all?' },
      { speaker: 'marta', es: 'Sí, medio kilo de fresas. Las pequeñas de ahí.',       en: 'Yes, half a kilo of strawberries. Those small ones there.' },
      { speaker: 'paco',  es: 'Buena elección, tienen más sabor.',                    en: 'Good choice, they have more flavour.' },
      { speaker: 'marta', es: '¿Cuánto le debo?',                                     en: 'How much do I owe you?' },
      { speaker: 'paco',  es: 'Son cuatro euros con veinte.',                         en: 'That comes to four euros twenty.' },
      { speaker: 'marta', es: 'Tome cinco.',                                          en: 'Here is five.' },
      { speaker: 'paco',  es: 'Y ochenta de vuelta. ¡Hasta la próxima!',              en: 'And eighty back. See you next time!' },
    ],
    questions: [
      {
        question: 'How many kilos of oranges does Marta buy in the end?',
        options:  ['Half a kilo', 'One', 'Three', 'Two'],
        answer:   3,
      },
      {
        question: 'Why does Paco say the oranges are good?',
        options:  ['They have just arrived from Valencia', 'They are the cheapest ones', 'They are organic', 'They are the last he has'],
        answer:   0,
      },
      {
        question: 'How much change does Marta get?',
        options:  ['Twenty cents', 'Eighty cents', 'Four euros', 'None'],
        answer:   1,
      },
    ],
  },

  hotel_problema: {
    id:          'hotel_problema',
    title:       'A Problem at the Hotel',
    description: 'A complaint made politely, and an apology that costs the hotel money.',
    settingEn:   'A hotel reception on the coast, late afternoon.',
    cefr:        'B1',
    tags:        ['travel', 'hotel', 'complaints', 'politeness'],
    speakers: [
      { id: 'sofia',  name: 'Sofía',  role: 'the receptionist' },
      { id: 'daniel', name: 'Daniel', role: 'a guest with a prepaid booking' },
    ],
    lines: [
      { speaker: 'daniel', es: 'Buenas tardes. Tengo una reserva a nombre de Daniel Ortega.',              en: 'Good afternoon. I have a booking under the name Daniel Ortega.' },
      { speaker: 'sofia',  es: 'Un momento, por favor. Sí, aquí está: habitación doble, tres noches.',     en: 'One moment, please. Yes, here it is: double room, three nights.' },
      { speaker: 'daniel', es: 'Exacto. Reservé una con vistas al mar.',                                   en: 'That is right. I booked one with a sea view.' },
      { speaker: 'sofia',  es: 'Déjeme comprobarlo. Lo siento muchísimo, pero esa habitación no está disponible.', en: 'Let me check. I am terribly sorry, but that room is not available.' },
      { speaker: 'daniel', es: '¿Cómo que no está disponible? La pagué por adelantado.',                   en: 'What do you mean it is not available? I paid for it in advance.' },
      { speaker: 'sofia',  es: 'Lo sé, y le pido disculpas. Ha habido un error con el sistema.',           en: 'I know, and I apologise. There has been an error with the system.' },
      { speaker: 'daniel', es: 'Ya, pero elegí este hotel precisamente por las vistas.',                   en: 'Right, but I chose this hotel precisely because of the view.' },
      { speaker: 'sofia',  es: 'Lo entiendo perfectamente. Puedo ofrecerle una suite en la última planta.', en: 'I completely understand. I can offer you a suite on the top floor.' },
      { speaker: 'daniel', es: '¿Una suite? ¿Y qué diferencia de precio hay?',                             en: 'A suite? And what is the difference in price?' },
      { speaker: 'sofia',  es: 'Ninguna. Corre a cargo del hotel, por las molestias.',                     en: 'None. The hotel covers it, for the inconvenience.' },
      { speaker: 'daniel', es: 'Bueno, en ese caso no hay ningún problema.',                               en: 'Well, in that case there is no problem at all.' },
      { speaker: 'sofia',  es: 'Gracias a usted por su paciencia. Aquí tiene la llave.',                   en: 'Thank you for your patience. Here is your key.' },
    ],
    questions: [
      {
        question: 'What is wrong with Daniel’s booking?',
        options:  ['The hotel is full', 'His name is spelled wrong', 'The sea-view room is not available', 'The dates are wrong'],
        answer:   2,
      },
      {
        question: 'What does Sofía offer him instead?',
        options:  ['A suite on the top floor', 'A refund', 'A room at another hotel', 'A free dinner'],
        answer:   0,
      },
      {
        question: 'How much more will the new room cost him?',
        options:  ['A small supplement', 'Double the price', 'Nothing at all', 'She does not say'],
        answer:   2,
      },
    ],
  },

  cita_medico: {
    id:          'cita_medico',
    title:       'At the Doctor’s',
    description: 'Symptoms, a diagnosis, and advice given entirely in commands.',
    settingEn:   'A health centre consulting room.',
    cefr:        'B1',
    tags:        ['health', 'body', 'appointments', 'advice'],
    speakers: [
      { id: 'elena',  name: 'Dra. Elena', role: 'the doctor' },
      { id: 'javier', name: 'Javier',     role: 'a patient with a sore throat' },
    ],
    lines: [
      { speaker: 'elena',  es: 'Buenos días, siéntese. ¿Qué le trae por aquí?',                            en: 'Good morning, take a seat. What brings you here?' },
      { speaker: 'javier', es: 'Llevo una semana con dolor de garganta y me cuesta tragar.',               en: 'I have had a sore throat for a week and it is hard to swallow.' },
      { speaker: 'elena',  es: '¿Ha tenido fiebre?',                                                       en: 'Have you had a fever?' },
      { speaker: 'javier', es: 'Un poco, sobre todo por la noche. Treinta y ocho y medio.',                en: 'A little, especially at night. Thirty-eight and a half.' },
      { speaker: 'elena',  es: '¿Y tos?',                                                                  en: 'And a cough?' },
      { speaker: 'javier', es: 'Sí, pero seca. No expulso nada.',                                          en: 'Yes, but a dry one. Nothing comes up.' },
      { speaker: 'elena',  es: 'Abra la boca y diga «aaa». Tiene la garganta muy irritada.',               en: 'Open your mouth and say "aah". Your throat is very inflamed.' },
      { speaker: 'javier', es: '¿Es grave?',                                                               en: 'Is it serious?' },
      { speaker: 'elena',  es: 'No, parece una infección vírica. Los antibióticos no le servirían de nada.', en: 'No, it looks like a viral infection. Antibiotics would do nothing for you.' },
      { speaker: 'javier', es: 'Entonces, ¿qué hago?',                                                     en: 'So what do I do?' },
      { speaker: 'elena',  es: 'Descanse, beba mucha agua y tome un ibuprofeno si le duele.',              en: 'Rest, drink plenty of water, and take an ibuprofen if it hurts.' },
      { speaker: 'javier', es: '¿Y si sigo igual la semana que viene?',                                    en: 'And if I am the same next week?' },
      { speaker: 'elena',  es: 'Entonces vuelva y le haré una prueba. Pero no creo que haga falta.',       en: 'Then come back and I will run a test. But I do not think it will be necessary.' },
    ],
    questions: [
      {
        question: 'How long has Javier had a sore throat?',
        options:  ['Since yesterday', 'Three days', 'A week', 'A month'],
        answer:   2,
      },
      {
        question: 'Why will the doctor not prescribe antibiotics?',
        options:  ['He is allergic to them', 'It looks like a viral infection', 'He has already taken some', 'The pharmacy has none left'],
        answer:   1,
      },
      {
        question: 'What should he do if nothing has changed by next week?',
        options:  ['Go to hospital', 'Take antibiotics anyway', 'Phone the pharmacy', 'Come back for a test'],
        answer:   3,
      },
    ],
  },
};

export function getDialogue(id: string | undefined): Dialogue | null {
  if (!id) return null;
  return DIALOGUES[id] ?? loadCustomDialogues()[id] ?? null;
}

/**
 * Every dialogue, in a stable order, for listing in the Listen tab.
 *
 * Built-in dialogues first, then imported ones, so a fresh import lengthens the list
 * rather than reordering exercises a learner already knows their way around.
 */
export function listDialogues(): Dialogue[] {
  return [...Object.values(DIALOGUES), ...Object.values(loadCustomDialogues())];
}

// ─── Import ───────────────────────────────────────────────────────────────────

/**
 * Dialogues imported from a JSON file in Settings, kept separate from the authored
 * `DIALOGUES` map above so an app update can never silently overwrite or drop something
 * a learner brought in themselves.
 *
 * Stored as one JSON blob under `app_settings` rather than a table: dialogues carry no
 * per-row progress to query against, so there is nothing a real table would buy that a
 * blob does not, and a blob is one read instead of a join across speakers/lines/questions.
 */
function loadCustomDialogues(): Record<string, Dialogue> {
  const raw = getAppSetting('custom_dialogues');
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    return (parsed && typeof parsed === 'object') ? parsed as Record<string, Dialogue> : {};
  } catch {
    return {};
  }
}

function saveCustomDialogues(map: Record<string, Dialogue>): void {
  setAppSetting('custom_dialogues', JSON.stringify(map));
}

export interface DialogueImportStats {
  /** Dialogues that did not exist and were added. */
  imported: number;
  /** Previously-imported dialogues whose content changed and was refreshed. */
  updated: number;
  /** Previously-imported dialogues byte-for-byte identical to the incoming copy. */
  unchanged: number;
  /** Entries rejected for missing or malformed required fields. */
  skipped: number;
  /** Entries rejected because their id belongs to a built-in dialogue. */
  reserved: number;
}

/**
 * Checked field by field rather than trusted, because a malformed dialogue fails loudly
 * and safely everywhere else — the player would rather refuse an import than crash on a
 * dialogue with no speakers or a line pointing at one that doesn't exist.
 */
function isValidDialogue(x: unknown): x is Dialogue {
  if (!x || typeof x !== 'object') return false;
  const d = x as Record<string, unknown>;

  if (typeof d.id !== 'string' || !d.id) return false;
  if (typeof d.title !== 'string' || !d.title) return false;
  if (typeof d.description !== 'string') return false;
  if (typeof d.settingEn !== 'string') return false;
  if (!['A1', 'A2', 'B1', 'B2'].includes(d.cefr as string)) return false;
  if (!Array.isArray(d.tags) || !d.tags.every(t => typeof t === 'string')) return false;

  if (!Array.isArray(d.speakers) || d.speakers.length < 2) return false;
  const speakerIds = new Set<string>();
  for (const s of d.speakers) {
    if (!s || typeof s !== 'object') return false;
    const speaker = s as Record<string, unknown>;
    if (typeof speaker.id !== 'string' || !speaker.id) return false;
    if (typeof speaker.name !== 'string' || !speaker.name) return false;
    if (typeof speaker.role !== 'string') return false;
    speakerIds.add(speaker.id);
  }

  if (!Array.isArray(d.lines) || d.lines.length === 0) return false;
  for (const l of d.lines) {
    if (!l || typeof l !== 'object') return false;
    const line = l as Record<string, unknown>;
    if (typeof line.speaker !== 'string' || !speakerIds.has(line.speaker)) return false;
    if (typeof line.es !== 'string' || !line.es) return false;
    if (typeof line.en !== 'string' || !line.en) return false;
  }

  if (!Array.isArray(d.questions)) return false;
  for (const q of d.questions) {
    if (!q || typeof q !== 'object') return false;
    const question = q as Record<string, unknown>;
    if (typeof question.question !== 'string' || !question.question) return false;
    if (!Array.isArray(question.options) || question.options.length < 2) return false;
    if (!question.options.every(o => typeof o === 'string')) return false;
    if (typeof question.answer !== 'number' || !(question.answer in question.options)) return false;
  }

  return true;
}

/**
 * Imports a batch of dialogues, merging into any already-imported copy by id rather than
 * skipping it — the same "export, edit, reimport" workflow the vocabulary batch import
 * supports. A built-in id is refused outright rather than shadowed, since an override
 * that only takes effect until the next app update would be a confusing thing to debug.
 */
export function importDialogueBatch(entries: unknown[]): DialogueImportStats {
  const stats: DialogueImportStats = { imported: 0, updated: 0, unchanged: 0, skipped: 0, reserved: 0 };
  const custom = loadCustomDialogues();

  for (const entry of entries) {
    if (!isValidDialogue(entry)) { stats.skipped++; continue; }

    if (DIALOGUES[entry.id]) { stats.reserved++; continue; }

    const existing = custom[entry.id];
    if (!existing) {
      custom[entry.id] = entry;
      stats.imported++;
    } else if (JSON.stringify(existing) === JSON.stringify(entry)) {
      stats.unchanged++;
    } else {
      custom[entry.id] = entry;
      stats.updated++;
    }
  }

  saveCustomDialogues(custom);
  return stats;
}

/** For the Settings screen, so it can show what's been imported and offer to clear it. */
export function customDialogueCount(): number {
  return Object.keys(loadCustomDialogues()).length;
}

/** Wipes every imported dialogue. Built-in dialogues are untouched. */
export function removeCustomDialogues(): void {
  saveCustomDialogues({});
}

/** Resolve a line's speaker. Falls back so a typo in an id cannot blank a line. */
export function speakerOf(dialogue: Dialogue, line: DialogueLine): DialogueSpeaker {
  return dialogue.speakers.find(s => s.id === line.speaker)
    ?? { id: line.speaker, name: line.speaker, role: '' };
}

/**
 * Rough spoken length, for the card.
 *
 * Deliberately an estimate rather than a measurement: the true duration depends on the
 * device's voice and the speed the learner picks, and neither is known from the list
 * screen. Roughly two words a second at learner pace, plus the pause between lines.
 */
export function estimateSeconds(dialogue: Dialogue, rate = 0.85): number {
  const words = dialogue.lines.reduce((n, l) => n + l.es.trim().split(/\s+/).length, 0);
  return Math.round(words / (2.2 * rate) + dialogue.lines.length * 0.6);
}
