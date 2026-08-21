import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View, Text, ScrollView, TouchableOpacity, StyleSheet, ActivityIndicator,
} from 'react-native';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useTheme, spacing, fontSize, radius, elevation, type Theme } from '../src/theme';
import {
  getDialogue, speakerOf,
  type ComprehensionQuestion, type Dialogue, type DialogueSpeaker,
} from '../src/dialogues';
import {
  useDialoguePlayer, listSpanishVoices, resolveStyles, previewVoice,
  RATE_OPTIONS, DEFAULT_RATE,
  type DialoguePlayback, type SpanishVoice, type VoiceAssignment, type VoiceOverrides,
} from '../src/dialogueAudio';
import { getSetting, setSetting } from '../src/acquisitionDb';

/**
 * Listening mode: one dialogue, played through the phone's voice.
 *
 * The screen is built around one idea — that the script is a *check*, not an aid. Text
 * shown alongside audio is read, not heard; the eye is faster than the ear and wins
 * every time, so a learner who can see the Spanish never has to decode any of it. The
 * transcript therefore starts hidden, and everything about revealing it is deliberate:
 * a whole-script toggle for after the first pass, and a per-line tap for the one
 * sentence that would not resolve no matter how many times it was replayed.
 */

/** Stable empty arrays, so the player's hooks are not re-run when the id is unknown. */
const NO_LINES: { speaker: string; es: string }[] = [];
const NO_SPEAKERS: DialogueSpeaker[] = [];

type ScriptMode = 'hidden' | 'spanish' | 'both';

const SCRIPT_MODES: { value: ScriptMode; label: string }[] = [
  { value: 'hidden',  label: 'Hidden'    },
  { value: 'spanish', label: 'Spanish'   },
  { value: 'both',    label: '+ English' },
];

export default function ListeningSessionScreen() {
  const t      = useTheme();
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const styles = makeStyles(t);

  const dialogue = useMemo(() => getDialogue(id), [id]);

  /**
   * Speed and script mode are remembered across dialogues.
   *
   * They are properties of the learner, not of the scene: someone who needs it slow with
   * the script hidden needs that in the next dialogue too, and re-setting both every time
   * is friction that eventually stops them opening the tab.
   */
  const [scriptMode, setScriptMode] = useState<ScriptMode>(() => readScriptMode());
  const initialRate = useMemo(readRate, []);

  /**
   * Voices the learner has chosen for particular characters, keyed by speaker id.
   *
   * Kept per dialogue rather than globally: `cliente` is a different person in the café
   * and at the market, and a voice picked for one has no bearing on the other.
   */
  const [overrides, setOverrides] = useState<VoiceOverrides>(() => readVoiceOverrides(id));
  /** Every Spanish voice this phone has, for the picker. Null while it is being fetched. */
  const [deviceVoices, setDeviceVoices] = useState<SpanishVoice[] | null>(null);
  const [openPicker, setOpenPicker] = useState<string | null>(null);

  const player = useDialoguePlayer(
    dialogue?.lines ?? NO_LINES,
    dialogue?.speakers ?? NO_SPEAKERS,
    initialRate,
    overrides,
  );

  useEffect(() => {
    let current = true;
    void listSpanishVoices().then(v => { if (current) setDeviceVoices(v); });
    return () => { current = false; };
  }, []);

  /** Lines the learner has uncovered one at a time while the script is hidden. */
  const [shownEs, setShownEs] = useState<Set<number>>(new Set());
  /** Lines showing their English, regardless of mode. */
  const [shownEn, setShownEn] = useState<Set<number>>(new Set());

  const [quizOpen, setQuizOpen] = useState(false);
  const [answers, setAnswers]   = useState<Record<number, number>>({});

  const scrollRef   = useRef<ScrollView>(null);
  const transcriptY = useRef(0);
  const lineY       = useRef<number[]>([]);

  // Reset everything that is per-dialogue when the route changes underneath us.
  useEffect(() => {
    setShownEs(new Set());
    setShownEn(new Set());
    setAnswers({});
    setQuizOpen(false);
    setOpenPicker(null);
    setOverrides(readVoiceOverrides(id));
    lineY.current = [];
  }, [id]);

  /**
   * Keep the line being spoken on screen.
   *
   * Parked a little below the top edge rather than pinned to it, so the lines about to be
   * spoken stay visible — following a conversation means seeing where it is going, and a
   * line that arrives at the very top of the viewport reads as the end of the exchange.
   */
  useEffect(() => {
    if (player.index < 0) return;
    const y = lineY.current[player.index];
    if (y === undefined) return;
    scrollRef.current?.scrollTo({ y: Math.max(0, transcriptY.current + y - 160), animated: true });
  }, [player.index]);

  // The quiz is the natural next step once the dialogue has played out, so it opens
  // itself rather than waiting to be found.
  useEffect(() => { if (player.finished) setQuizOpen(true); }, [player.finished]);

  const changeScriptMode = useCallback((mode: ScriptMode) => {
    setScriptMode(mode);
    persistScriptMode(mode);
    // Going back to hidden has to actually hide: leaving the individually uncovered
    // lines on screen would make the control look broken.
    if (mode === 'hidden') { setShownEs(new Set()); setShownEn(new Set()); }
  }, []);

  const changeRate = useCallback((rate: number) => {
    player.changeRate(rate);
    persistRate(rate);
  }, [player]);

  /**
   * Give a character a different voice, and say something in it straight away.
   *
   * `null` clears the choice and hands them back to the automatic assignment. The sample
   * is resolved synchronously from the voice list this screen already holds, so
   * "Automatic" can be previewed too rather than being the one option you have to take
   * on trust — and it is that character's own opening line, because a voice is only
   * worth judging on the words it will actually be saying.
   */
  const chooseVoice = useCallback((speakerId: string, voiceId: string | null) => {
    if (!dialogue) return;
    player.pause();

    const next: VoiceOverrides = { ...overrides };
    if (voiceId === null) delete next[speakerId]; else next[speakerId] = voiceId;
    setOverrides(next);
    persistVoiceOverrides(dialogue.id, next);

    const resolved = resolveStyles(dialogue.speakers, deviceVoices ?? [], next);
    const sample   = dialogue.lines.find(l => l.speaker === speakerId)?.es;
    if (sample) previewVoice(resolved.styles[speakerId], sample);
  }, [dialogue, overrides, deviceVoices, player]);

  const toggle = (set: Set<number>, i: number) => {
    const next = new Set(set);
    if (next.has(i)) next.delete(i); else next.add(i);
    return next;
  };

  if (!dialogue) {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: t.bg, justifyContent: 'center', alignItems: 'center', padding: spacing.xl }}>
        <Ionicons name="headset-outline" size={48} color={t.muted} />
        <Text style={{ color: t.text, fontSize: fontSize.lg, fontWeight: '800', marginTop: spacing.lg, textAlign: 'center' }}>
          That dialogue is not available
        </Text>
        <Text style={{ color: t.muted, fontSize: fontSize.sm, marginTop: spacing.sm, textAlign: 'center' }}>
          Pick another one from the Listen tab.
        </Text>
        <TouchableOpacity style={styles.primaryBtn} onPress={() => router.back()}>
          <Text style={{ color: '#fff', fontWeight: '800' }}>Go Back</Text>
        </TouchableOpacity>
      </SafeAreaView>
    );
  }

  const total    = dialogue.lines.length;
  const progress = player.index < 0 ? 0 : (player.index + 1) / total;

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: t.bg }}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()} hitSlop={12}>
          <Text style={{ color: t.accent, fontSize: fontSize.md, fontWeight: '700' }}>‹ Back</Text>
        </TouchableOpacity>
        <Text
          style={{ color: t.text, fontWeight: '800', fontSize: fontSize.md, flex: 1, textAlign: 'center' }}
          numberOfLines={1}
        >
          {dialogue.title}
        </Text>
        <Text style={{ color: t.muted, fontSize: fontSize.sm, fontWeight: '700', minWidth: 44, textAlign: 'right' }}>
          {player.index < 0 ? `${total} lines` : `${player.index + 1}/${total}`}
        </Text>
      </View>

      <View style={styles.track}>
        <View style={[styles.fill, { width: `${Math.round(progress * 100)}%` }]} />
      </View>

      <ScrollView
        ref={scrollRef}
        contentContainerStyle={{ padding: spacing.lg, gap: spacing.md, paddingBottom: spacing.xxl }}
      >
        {/* ── Who is talking ──────────────────────────────────────── */}
        <View style={styles.card}>
          <Text style={styles.cardTitle}>THE SCENE</Text>
          <Text style={{ color: t.text2, fontSize: fontSize.sm }}>{dialogue.settingEn}</Text>

          <CastList
            dialogue={dialogue}
            deviceVoices={deviceVoices}
            assignment={player.voices}
            overrides={overrides}
            open={openPicker}
            onOpen={setOpenPicker}
            onChoose={chooseVoice}
            t={t}
          />

          {deviceVoices !== null && deviceVoices.length > 1 && (
            <Text style={{ color: t.muted2, fontSize: fontSize.xs }}>
              Voices are picked from different Spanish-speaking regions where the phone has
              them. Tap a character to hear and change theirs.
            </Text>
          )}
        </View>

        {player.warning && (
          <View style={[styles.banner, { backgroundColor: t.yellowSoft, borderColor: t.yellow }]}>
            <Ionicons name="information-circle-outline" size={17} color={t.yellow} />
            <Text style={{ color: t.text2, fontSize: fontSize.sm, flex: 1 }}>{player.warning}</Text>
          </View>
        )}

        {player.error && (
          <View style={[styles.banner, { backgroundColor: t.redSoft, borderColor: t.red }]}>
            <Ionicons name="alert-circle-outline" size={17} color={t.red} />
            <Text style={{ color: t.text2, fontSize: fontSize.sm, flex: 1 }}>{player.error}</Text>
          </View>
        )}

        {/* ── Transcript ──────────────────────────────────────────── */}
        <View
          style={{ gap: spacing.sm }}
          onLayout={e => { transcriptY.current = e.nativeEvent.layout.y; }}
        >
          {dialogue.lines.map((line, i) => {
            const speaker    = speakerOf(dialogue, line);
            const speakerIdx = dialogue.speakers.findIndex(s => s.id === speaker.id);
            const colour     = speakerColour(speakerIdx, t);
            const active     = player.index === i;
            const showEs     = scriptMode !== 'hidden' || shownEs.has(i);
            const showEn     = scriptMode === 'both'   || shownEn.has(i);

            return (
              <View
                key={i}
                onLayout={e => { lineY.current[i] = e.nativeEvent.layout.y; }}
                style={[
                  styles.line,
                  active && { borderColor: colour, backgroundColor: t.surface2 },
                ]}
              >
                {/* Replay is its own control rather than the whole row, so that tapping
                    the text can mean "show me" without also meaning "say it again". */}
                <TouchableOpacity
                  onPress={() => player.replayLine(i)}
                  hitSlop={8}
                  style={[styles.lineBtn, { borderColor: colour }]}
                >
                  <Ionicons
                    name={active && player.playing ? 'volume-high' : 'play'}
                    size={14}
                    color={colour}
                  />
                </TouchableOpacity>

                <TouchableOpacity
                  style={{ flex: 1, gap: 3 }}
                  activeOpacity={0.7}
                  onPress={() => {
                    if (!showEs) setShownEs(s => toggle(s, i));
                    else setShownEn(s => toggle(s, i));
                  }}
                >
                  <Text style={{ color: colour, fontSize: fontSize.xs, fontWeight: '800', letterSpacing: 0.4 }}>
                    {speaker.name.toUpperCase()}
                  </Text>

                  {showEs ? (
                    <Text style={{
                      color: active ? t.text : t.text2,
                      fontSize: fontSize.md,
                      fontWeight: active ? '700' : '400',
                    }}>
                      {line.es}
                    </Text>
                  ) : (
                    /* A bar the width of the line it is covering. Showing the shape of
                       what is being said — long line, short line — is the one clue that
                       helps rather than replaces listening. */
                    <View style={styles.hiddenRow}>
                      <View style={[styles.hiddenBar, { width: `${hiddenWidth(line.es)}%` }]} />
                      <Text style={{ color: t.muted2, fontSize: fontSize.xs }}>tap to reveal</Text>
                    </View>
                  )}

                  {showEn && (
                    <Text style={{ color: t.muted, fontSize: fontSize.sm, fontStyle: 'italic' }}>
                      {line.en}
                    </Text>
                  )}
                </TouchableOpacity>
              </View>
            );
          })}
        </View>

        {/* ── Comprehension ───────────────────────────────────────── */}
        {!quizOpen && dialogue.questions.length > 0 && (
          <TouchableOpacity style={styles.secondaryBtn} onPress={() => setQuizOpen(true)}>
            <Ionicons name="help-circle-outline" size={18} color={t.accent} />
            <Text style={{ color: t.accent, fontWeight: '800', fontSize: fontSize.md }}>
              Check what you understood
            </Text>
          </TouchableOpacity>
        )}

        {quizOpen && dialogue.questions.length > 0 && (
          <Quiz
            key={dialogue.id}
            questions={dialogue.questions}
            answers={answers}
            onAnswer={(qi, oi) => setAnswers(a => (qi in a ? a : { ...a, [qi]: oi }))}
            onReplay={() => { player.restart(); }}
            t={t}
          />
        )}
      </ScrollView>

      <Transport player={player} onRate={changeRate} t={t} />

      {/* ── Script control ──────────────────────────────────────────
          Below the transport rather than above it: the transport is what gets used
          every few seconds, so it takes the position under the thumb. */}
      <View style={styles.segmentBar}>
        <Text style={{ color: t.muted, fontSize: fontSize.xs, fontWeight: '700' }}>SCRIPT</Text>
        <View style={styles.segment}>
          {SCRIPT_MODES.map(mode => {
            const on = scriptMode === mode.value;
            return (
              <TouchableOpacity
                key={mode.value}
                style={[styles.segmentItem, on && { backgroundColor: t.accent }]}
                onPress={() => changeScriptMode(mode.value)}
              >
                <Text style={{
                  color: on ? '#fff' : t.text2,
                  fontSize: fontSize.xs, fontWeight: '800',
                }}>
                  {mode.label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
      </View>
    </SafeAreaView>
  );
}

// ─── Pieces ───────────────────────────────────────────────────────────────────

/**
 * Who is in the scene, and who is voicing them.
 *
 * The voice belongs on the character rather than in a settings screen. It is a property
 * of *this* Miguel in *this* café — and the moment a learner notices the waiter sounds
 * wrong is while they are looking at him, not two screens away.
 */
function CastList({ dialogue, deviceVoices, assignment, overrides, open, onOpen, onChoose, t }: {
  dialogue: Dialogue;
  deviceVoices: SpanishVoice[] | null;
  assignment: VoiceAssignment | null;
  overrides: VoiceOverrides;
  open: string | null;
  onOpen: (speakerId: string | null) => void;
  onChoose: (speakerId: string, voiceId: string | null) => void;
  t: Theme;
}) {
  const styles = makeStyles(t);

  return (
    <>
      {dialogue.speakers.map((speaker, i) => {
        const colour  = speakerColour(i, t);
        const chosen  = overrides[speaker.id];
        const isOpen  = open === speaker.id;
        const current = deviceVoices?.find(
          v => v.identifier === assignment?.styles[speaker.id]?.voice,
        ) ?? null;

        return (
          <View key={speaker.id} style={{ gap: spacing.sm }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
              <View style={[styles.dot, { backgroundColor: colour }]} />
              <Text style={{ color: t.text, fontSize: fontSize.sm, fontWeight: '700' }}>
                {speaker.name}
              </Text>
              <Text style={{ color: t.muted, fontSize: fontSize.sm, flex: 1 }} numberOfLines={2}>
                {speaker.role}
              </Text>
            </View>

            <TouchableOpacity
              style={[styles.voiceChip, isOpen && { borderColor: colour }]}
              onPress={() => onOpen(isOpen ? null : speaker.id)}
              disabled={deviceVoices === null}
              activeOpacity={0.8}
            >
              <Ionicons name="mic-outline" size={14} color={colour} />
              <Text
                style={{ color: t.text2, fontSize: fontSize.xs, fontWeight: '700', flex: 1 }}
                numberOfLines={1}
              >
                {deviceVoices === null
                  ? 'Finding voices…'
                  : current ? `${current.label} · ${current.region}` : 'Device default voice'}
              </Text>
              {/* Says the choice was made for you, and so can be taken back. */}
              {!chosen && current && (
                <Text style={{ color: t.muted2, fontSize: fontSize.xs }}>auto</Text>
              )}
              <Ionicons name={isOpen ? 'chevron-up' : 'chevron-down'} size={14} color={t.muted} />
            </TouchableOpacity>

            {isOpen && deviceVoices !== null && (
              <View style={styles.voiceList}>
                {deviceVoices.length === 0 ? (
                  <Text style={{ color: t.muted, fontSize: fontSize.xs, padding: spacing.sm }}>
                    This phone reports no Spanish voices. Install one under the system
                    text-to-speech settings and reopen the app.
                  </Text>
                ) : (
                  <>
                    <VoiceRow
                      label="Automatic"
                      sub={current ? `${current.label} · ${current.region}` : 'device default'}
                      selected={!chosen}
                      onPress={() => onChoose(speaker.id, null)}
                      t={t}
                    />
                    {deviceVoices.map(voice => (
                      <VoiceRow
                        key={voice.identifier}
                        label={voice.label}
                        sub={voice.region}
                        badge={voice.enhanced ? 'HD' : undefined}
                        selected={chosen === voice.identifier}
                        onPress={() => onChoose(speaker.id, voice.identifier)}
                        t={t}
                      />
                    ))}
                  </>
                )}
              </View>
            )}
          </View>
        );
      })}
    </>
  );
}

function VoiceRow({ label, sub, badge, selected, onPress, t }: {
  label: string; sub: string; badge?: string; selected: boolean; onPress: () => void; t: Theme;
}) {
  const styles = makeStyles(t);

  return (
    <TouchableOpacity
      style={[styles.voiceRow, selected && { backgroundColor: t.accentSoft }]}
      onPress={onPress}
      activeOpacity={0.75}
    >
      <Ionicons
        name={selected ? 'radio-button-on' : 'radio-button-off'}
        size={15}
        color={selected ? t.accent : t.muted2}
      />
      <Text style={{
        color: selected ? t.accent : t.text2,
        fontSize: fontSize.sm,
        fontWeight: selected ? '700' : '400',
      }}>
        {label}
      </Text>
      <Text style={{ color: t.muted, fontSize: fontSize.xs, flex: 1 }} numberOfLines={1}>{sub}</Text>
      {badge && (
        <View style={styles.badge}>
          <Text style={{ color: t.green, fontSize: 9, fontWeight: '800' }}>{badge}</Text>
        </View>
      )}
      {/* Tapping a voice plays it rather than merely selecting it — the whole point is
          to hear the difference, and a silent radio button would hide it. */}
      <Ionicons name="play-circle-outline" size={16} color={t.muted} />
    </TouchableOpacity>
  );
}

/** Play, skip and speed. Disabled until the voice list has resolved. */
function Transport({ player, onRate, t }: {
  player: DialoguePlayback; onRate: (rate: number) => void; t: Theme;
}) {
  const styles = makeStyles(t);
  const ready  = player.voices !== null;

  return (
    <View style={styles.transport}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.lg }}>
        <TouchableOpacity onPress={player.restart} disabled={!ready} hitSlop={10} style={{ opacity: ready ? 1 : 0.4 }}>
          <Ionicons name="refresh" size={22} color={t.text2} />
        </TouchableOpacity>

        <TouchableOpacity onPress={() => player.step(-1)} disabled={!ready} hitSlop={10} style={{ opacity: ready ? 1 : 0.4 }}>
          <Ionicons name="play-skip-back" size={26} color={t.text} />
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.playBtn, !ready && { opacity: 0.5 }]}
          onPress={() => (player.playing ? player.pause() : player.play())}
          disabled={!ready}
          activeOpacity={0.85}
        >
          {ready
            ? <Ionicons name={player.playing ? 'pause' : 'play'} size={28} color="#fff" />
            : <ActivityIndicator color="#fff" />}
        </TouchableOpacity>

        <TouchableOpacity onPress={() => player.step(1)} disabled={!ready} hitSlop={10} style={{ opacity: ready ? 1 : 0.4 }}>
          <Ionicons name="play-skip-forward" size={26} color={t.text} />
        </TouchableOpacity>

        <View style={{ width: 22 }} />
      </View>

      <View style={styles.segment}>
        {RATE_OPTIONS.map(option => {
          const on = Math.abs(player.rate - option.value) < 0.001;
          return (
            <TouchableOpacity
              key={option.value}
              style={[styles.segmentItem, on && { backgroundColor: t.accent }]}
              onPress={() => onRate(option.value)}
            >
              <Text style={{ color: on ? '#fff' : t.text2, fontSize: fontSize.xs, fontWeight: '800' }}>
                {option.label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>
    </View>
  );
}

/**
 * Did any of it land?
 *
 * Options are shuffled once per mount so the correct answer never sits at the same
 * position twice, and an answered question locks: the value is in committing to what you
 * heard, and a second guess after seeing the first was wrong measures nothing.
 */
function Quiz({ questions, answers, onAnswer, onReplay, t }: {
  questions: ComprehensionQuestion[];
  answers: Record<number, number>;
  onAnswer: (questionIndex: number, optionIndex: number) => void;
  onReplay: () => void;
  t: Theme;
}) {
  const styles = makeStyles(t);

  const shuffled = useMemo(
    () => questions.map(q => shuffle(q.options.map((text, i) => ({ text, correct: i === q.answer })))),
    [questions],
  );

  const answered = Object.keys(answers).length;
  const score    = Object.entries(answers)
    .filter(([qi, oi]) => shuffled[Number(qi)]?.[oi]?.correct)
    .length;

  return (
    <View style={{ gap: spacing.md }}>
      <View style={styles.card}>
        <Text style={styles.cardTitle}>WHAT DID YOU HEAR?</Text>
        <Text style={{ color: t.muted, fontSize: fontSize.xs }}>
          Answer from what you understood, not from the script.
        </Text>
      </View>

      {questions.map((q, qi) => {
        const options = shuffled[qi]!;
        const chosen  = answers[qi];
        const done    = chosen !== undefined;

        return (
          <View key={qi} style={styles.card}>
            <Text style={{ color: t.text, fontSize: fontSize.md, fontWeight: '700' }}>{q.question}</Text>

            {options.map((option, oi) => {
              const picked  = chosen === oi;
              // Once answered, the right answer is always marked — being told you were
              // wrong without being told what was right is the least useful feedback there is.
              const reveal  = done && option.correct;
              const wrong   = done && picked && !option.correct;

              return (
                <TouchableOpacity
                  key={oi}
                  disabled={done}
                  onPress={() => onAnswer(qi, oi)}
                  activeOpacity={0.8}
                  style={[
                    styles.option,
                    reveal && { borderColor: t.green, backgroundColor: t.greenSoft },
                    wrong  && { borderColor: t.red,   backgroundColor: t.redSoft   },
                  ]}
                >
                  <Text style={{
                    color: reveal ? t.green : wrong ? t.red : t.text2,
                    fontSize: fontSize.sm,
                    fontWeight: reveal || wrong ? '700' : '400',
                    flex: 1,
                  }}>
                    {option.text}
                  </Text>
                  {reveal && <Ionicons name="checkmark-circle" size={17} color={t.green} />}
                  {wrong  && <Ionicons name="close-circle"     size={17} color={t.red}   />}
                </TouchableOpacity>
              );
            })}
          </View>
        );
      })}

      {answered === questions.length && (
        <View style={[styles.card, { borderColor: score === questions.length ? t.green : t.border }]}>
          <Text style={{ color: t.text, fontSize: fontSize.lg, fontWeight: '800', textAlign: 'center' }}>
            {score} / {questions.length}
          </Text>
          <Text style={{ color: t.muted, fontSize: fontSize.sm, textAlign: 'center' }}>
            {score === questions.length
              ? 'All of it landed. Try it again at native speed with the script hidden.'
              : 'Play it again with the script hidden — the lines you missed are the ones worth replaying.'}
          </Text>
          <TouchableOpacity style={styles.secondaryBtn} onPress={onReplay}>
            <Ionicons name="refresh" size={17} color={t.accent} />
            <Text style={{ color: t.accent, fontWeight: '800', fontSize: fontSize.md }}>Listen again</Text>
          </TouchableOpacity>
        </View>
      )}
    </View>
  );
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

const SPEAKER_COLOURS = (t: Theme) => [t.accent, t.blue, t.purple, t.green];

function speakerColour(index: number, t: Theme): string {
  const palette = SPEAKER_COLOURS(t);
  return palette[Math.max(0, index) % palette.length]!;
}

/**
 * Width of the bar standing in for a hidden line, as a rough proxy for its length.
 *
 * Capped well short of the full width so the "tap to reveal" label beside it always has
 * room — a bar that pushed the label into wrapping would make the longest lines, the
 * ones most in need of a hint, the ugliest rows on screen.
 */
function hiddenWidth(text: string): number {
  return Math.min(58, Math.max(20, Math.round(text.length * 1.1)));
}

function shuffle<T>(items: T[]): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

/**
 * Preferences are best-effort.
 *
 * A failed read of the settings table must not stop a dialogue from playing, so every
 * access falls back to the default rather than propagating.
 */
function readRate(): number {
  try {
    const raw = Number(getSetting('listening_rate'));
    return RATE_OPTIONS.some(o => Math.abs(o.value - raw) < 0.001) ? raw : DEFAULT_RATE;
  } catch {
    return DEFAULT_RATE;
  }
}

function persistRate(rate: number): void {
  try { setSetting('listening_rate', String(rate)); } catch { /* preference only */ }
}

/**
 * Voice choices for every dialogue, in one settings row.
 *
 * Keyed `dialogueId:speakerId`, because speaker ids are only unique within a dialogue —
 * `cliente` is a different person in the café and at the market, and letting a choice
 * made for one silently apply to the other would be a bug nobody would think to report.
 */
const VOICE_SETTING = 'listening_voices';

function readAllVoiceOverrides(): Record<string, string> {
  try {
    const raw = getSetting(VOICE_SETTING);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};

    // Rebuilt entry by entry rather than trusted wholesale: this row is the one piece of
    // stored state with a shape, and a half-written or hand-edited value must degrade to
    // "no choices made" rather than reach the speech engine.
    const out: Record<string, string> = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof value === 'string') out[key] = value;
    }
    return out;
  } catch {
    return {};
  }
}

function readVoiceOverrides(dialogueId: string | undefined): VoiceOverrides {
  if (!dialogueId) return {};
  const prefix = `${dialogueId}:`;
  const out: VoiceOverrides = {};
  for (const [key, value] of Object.entries(readAllVoiceOverrides())) {
    if (key.startsWith(prefix)) out[key.slice(prefix.length)] = value;
  }
  return out;
}

function persistVoiceOverrides(dialogueId: string, overrides: VoiceOverrides): void {
  try {
    const all    = readAllVoiceOverrides();
    const prefix = `${dialogueId}:`;
    // Cleared first, so clearing a choice back to Automatic actually removes it.
    for (const key of Object.keys(all)) if (key.startsWith(prefix)) delete all[key];
    for (const [speakerId, voiceId] of Object.entries(overrides)) all[prefix + speakerId] = voiceId;
    setSetting(VOICE_SETTING, JSON.stringify(all));
  } catch { /* preference only */ }
}

function readScriptMode(): ScriptMode {
  try {
    const raw = getSetting('listening_script_mode');
    return SCRIPT_MODES.some(m => m.value === raw) ? raw as ScriptMode : 'hidden';
  } catch {
    return 'hidden';
  }
}

function persistScriptMode(mode: ScriptMode): void {
  try { setSetting('listening_script_mode', mode); } catch { /* preference only */ }
}

function makeStyles(t: Theme) {
  return StyleSheet.create({
    header: {
      flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
      paddingHorizontal: spacing.lg, paddingVertical: spacing.md, gap: spacing.md,
    },
    track: {
      height: 3, backgroundColor: t.border,
    },
    fill: {
      height: '100%', backgroundColor: t.accent,
    },
    card: {
      backgroundColor: t.surface, borderColor: t.border, borderWidth: 1,
      borderRadius: radius.lg, padding: spacing.lg, gap: spacing.sm,
      ...elevation.card,
    },
    cardTitle: {
      color: t.muted, fontSize: fontSize.xs, fontWeight: '800', letterSpacing: 1,
    },
    banner: {
      flexDirection: 'row', gap: spacing.sm, alignItems: 'flex-start',
      borderRadius: radius.lg, borderWidth: 1, padding: spacing.md,
    },
    dot: {
      width: 9, height: 9, borderRadius: radius.full,
    },
    voiceChip: {
      flexDirection: 'row', alignItems: 'center', gap: spacing.sm,
      backgroundColor: t.surface2, borderRadius: radius.full,
      borderWidth: 1, borderColor: t.border,
      paddingHorizontal: spacing.md, paddingVertical: 7,
      marginLeft: 17,
    },
    voiceList: {
      backgroundColor: t.surface2, borderRadius: radius.md,
      borderWidth: 1, borderColor: t.border,
      marginLeft: 17, padding: 3, gap: 2,
    },
    voiceRow: {
      flexDirection: 'row', alignItems: 'center', gap: spacing.sm,
      borderRadius: radius.sm,
      paddingHorizontal: spacing.sm, paddingVertical: spacing.sm,
    },
    badge: {
      backgroundColor: t.greenSoft, borderRadius: radius.sm,
      paddingHorizontal: 5, paddingVertical: 1,
    },
    line: {
      flexDirection: 'row', gap: spacing.md, alignItems: 'flex-start',
      backgroundColor: t.surface, borderRadius: radius.lg,
      borderWidth: 1, borderColor: t.border,
      padding: spacing.md,
    },
    lineBtn: {
      width: 28, height: 28, borderRadius: radius.full,
      borderWidth: 1, alignItems: 'center', justifyContent: 'center',
      marginTop: 2,
    },
    hiddenRow: {
      flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: 3,
    },
    hiddenBar: {
      height: 10, borderRadius: radius.full, backgroundColor: t.surface3, flexShrink: 0,
    },
    option: {
      flexDirection: 'row', alignItems: 'center', gap: spacing.sm,
      borderWidth: 1, borderColor: t.border, borderRadius: radius.md,
      paddingHorizontal: spacing.md, paddingVertical: spacing.md,
    },
    transport: {
      borderTopWidth: 1, borderTopColor: t.border, backgroundColor: t.bg2,
      paddingHorizontal: spacing.lg, paddingTop: spacing.md, paddingBottom: spacing.sm,
      gap: spacing.md,
    },
    playBtn: {
      width: 60, height: 60, borderRadius: radius.full, backgroundColor: t.accent,
      alignItems: 'center', justifyContent: 'center',
      ...elevation.raised,
    },
    segment: {
      flexDirection: 'row', backgroundColor: t.surface3, borderRadius: radius.full,
      padding: 3, gap: 3,
    },
    segmentItem: {
      flex: 1, alignItems: 'center', paddingVertical: 7, borderRadius: radius.full,
    },
    segmentBar: {
      flexDirection: 'row', alignItems: 'center', gap: spacing.md,
      backgroundColor: t.bg2, paddingHorizontal: spacing.lg, paddingBottom: spacing.md,
    },
    primaryBtn: {
      backgroundColor: t.accent, borderRadius: radius.lg,
      paddingVertical: spacing.md, paddingHorizontal: spacing.xxl, marginTop: spacing.xl,
    },
    secondaryBtn: {
      flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.sm,
      borderWidth: 1, borderColor: t.accent, borderRadius: radius.lg,
      paddingVertical: spacing.md,
    },
  });
}
