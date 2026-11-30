<?php

namespace App\Services;

/**
 * Builds the card for each class on the "My classes" page.
 * No database or HTTP in here, so it can be tested with plain arrays.
 *
 * A "class" is one stream taught for one subject (a teacher), or a whole stream across all
 * subjects (HOI and Deputy, where subjectId is null).
 */
class ClassSummaries
{
    /** How many recent exams the trend line shows. */
    private const TREND_POINTS = 5;

    private array $marks = []; // [streamId][subjectId][examId] => list of [learnerId, pct]

    /**
     * @param array $exams   ordered [[id, name, max], ...] for the year
     * @param array $records list of [streamId, subjectId, examId, learnerId, pct|null]  (pct null = ABS)
     */
    public function __construct(private array $exams, array $records)
    {
        foreach ($records as [$streamId, $subjectId, $examId, $learnerId, $pct]) {
            $this->marks[(int) $streamId][(int) $subjectId][(int) $examId][] = [(int) $learnerId, $pct];
        }
    }

    /**
     * @param array $classes          [[streamId, subjectId|null, label, code, subject, classTeacher], ...]
     * @param array $learnersByStream streamId => [[id, admNo, name], ...]
     * @param array $takes            subjectId => [learnerId => true]  (who takes the subject)
     * @param array $entered          "stream:subject" => marks entered for the latest exam (any status)
     * @param array $sheets           "stream:subject" => sheet status for the latest exam
     * @param array $expected         streamId => [subjectId, ...] the subjects taught in that stream
     */
    public function build(array $classes, array $learnersByStream, array $takes, array $entered, array $sheets, array $expected, ?int $latestExamId): array
    {
        $out = [];

        foreach ($classes as $c) {
            $streamId = (int) $c['streamId'];
            $subjectId = $c['subjectId'] === null ? null : (int) $c['subjectId'];

            $roster = $learnersByStream[$streamId] ?? [];
            if ($subjectId !== null && ! empty($takes[$subjectId])) {
                // Only the learners who take this subject. If nobody in the stream is recorded as
                // taking it, show the whole stream rather than an empty class.
                $taking = array_values(array_filter($roster, fn ($l) => isset($takes[$subjectId][$l['id']])));
                if ($taking) {
                    $roster = $taking;
                }
            }
            $inRoster = [];
            foreach ($roster as $l) {
                $inRoster[$l['id']] = true;
            }

            $means = $this->examMeans($streamId, $subjectId, $inRoster);
            $trend = array_slice(array_values($means), -self::TREND_POINTS);
            $mean = $trend ? end($trend) : null;
            $previous = count($trend) > 1 ? $trend[count($trend) - 2] : $mean;

            $out[] = [
                'id'            => $streamId.'-'.($subjectId ?? 'all'),
                'streamId'      => $streamId,
                'subjectId'     => $subjectId,
                'code'          => $c['code'],
                'name'          => $c['label'],
                'subject'       => $c['subject'],
                'learners'      => count($roster),
                'mean'          => $mean,
                'previousMean'  => $previous,
                'attendance'    => null, // filled in once the attendance tables are connected
                'marksSubmitted' => $this->marksEntered($streamId, $subjectId, count($roster), $latestExamId, $entered, $sheets, $expected),
                'trend'         => $trend,
                'nextLesson'    => null, // filled in once the timetable table is connected
                'classTeacher'  => (bool) ($c['classTeacher'] ?? false),
                'roster'        => $roster,
            ];
        }

        return $out;
    }

    /** examId => mean % for the exams that have marks, in exam order. */
    private function examMeans(int $streamId, ?int $subjectId, array $inRoster): array
    {
        $subjects = $subjectId !== null ? [$subjectId] : array_keys($this->marks[$streamId] ?? []);

        $means = [];
        foreach ($this->exams as $e) {
            $vals = [];
            foreach ($subjects as $sid) {
                foreach ($this->marks[$streamId][$sid][(int) $e['id']] ?? [] as [$learnerId, $pct]) {
                    if ($pct !== null && isset($inRoster[$learnerId])) {
                        $vals[] = $pct;
                    }
                }
            }
            if ($vals) {
                $means[(int) $e['id']] = round(array_sum($vals) / count($vals), 1);
            }
        }

        return $means;
    }

    /** Percent of the latest exam's marks that are in. Null when no exam has been set up. */
    private function marksEntered(int $streamId, ?int $subjectId, int $learners, ?int $latestExamId, array $entered, array $sheets, array $expected): ?int
    {
        if ($latestExamId === null) {
            return null;
        }

        if ($subjectId !== null) {
            $n = (int) ($entered["{$streamId}:{$subjectId}"] ?? 0);

            return $learners > 0 ? (int) min(100, round($n / $learners * 100)) : 0;
        }

        // Whole stream: how many of its subject sheets are submitted or published
        $subjects = $expected[$streamId] ?? [];
        if (! $subjects) {
            return 0;
        }
        $done = count(array_filter($subjects, fn ($s) => in_array($sheets["{$streamId}:{$s}"] ?? '', ['submitted', 'published'], true)));

        return (int) round($done / count($subjects) * 100);
    }
}