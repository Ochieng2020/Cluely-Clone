import type { AssistLanguage, AssistRequest } from '@rehearsal/shared'

export const sampleQuestions = {
  coding: 'Solve Two Sum. Given an array and a target, return the indices of two elements that add up to the target.',
  behavioral: 'Tell me about a time you handled a disagreement with a teammate.',
} as const

const solutions: Record<AssistLanguage, { syntax: string; code: string }> = {
  TypeScript: {
    syntax: 'typescript',
    code: [
      'function twoSum(nums: number[], target: number): number[] {',
      '  const seen = new Map<number, number>()',
      '  for (const [index, value] of nums.entries()) {',
      '    const match = seen.get(target - value)',
      '    if (match !== undefined) return [match, index]',
      '    seen.set(value, index)',
      '  }',
      '  return []',
      '}',
    ].join('\n'),
  },
  JavaScript: {
    syntax: 'javascript',
    code: [
      'function twoSum(nums, target) {',
      '  const seen = new Map()',
      '  for (const [index, value] of nums.entries()) {',
      '    const match = seen.get(target - value)',
      '    if (match !== undefined) return [match, index]',
      '    seen.set(value, index)',
      '  }',
      '  return []',
      '}',
    ].join('\n'),
  },
  Python: {
    syntax: 'python',
    code: [
      'def two_sum(nums: list[int], target: int) -> list[int]:',
      '    seen: dict[int, int] = {}',
      '    for index, value in enumerate(nums):',
      '        match = target - value',
      '        if match in seen:',
      '            return [seen[match], index]',
      '        seen[value] = index',
      '    return []',
    ].join('\n'),
  },
  Java: {
    syntax: 'java',
    code: [
      'import java.util.HashMap;',
      'import java.util.Map;',
      '',
      'class Solution {',
      '    int[] twoSum(int[] nums, int target) {',
      '        Map<Long, Integer> seen = new HashMap<>();',
      '        for (int i = 0; i < nums.length; i++) {',
      '            long value = nums[i];',
      '            Integer match = seen.get(target - value);',
      '            if (match != null) return new int[] { match, i };',
      '            seen.put(value, i);',
      '        }',
      '        return new int[0];',
      '    }',
      '}',
    ].join('\n'),
  },
  'C++': {
    syntax: 'cpp',
    code: [
      '#include <unordered_map>',
      '#include <vector>',
      '',
      'std::vector<std::size_t> twoSum(const std::vector<int>& nums, int target) {',
      '    std::unordered_map<long long, std::size_t> seen;',
      '    for (std::size_t i = 0; i < nums.size(); ++i) {',
      '        const long long value = nums[i];',
      '        auto match = seen.find(target - value);',
      '        if (match != seen.end()) return {match->second, i};',
      '        seen[value] = i;',
      '    }',
      '    return {};',
      '}',
    ].join('\n'),
  },
}

const twoSum = /\btwo[\s-]*sum\b|\bpair\b.*\badds? up\b/i
const disagreement = /\b(disagreement|disagreed|conflict)\b.*\b(teammate|team member|coworker|colleague|team)\b/i
const duplicateFollowUp = /\b(duplicates?|repeated|same value|same number|same element)\b/i
const behavioralFollowUp = /\b(result|impact|metric|reflection|learned)\b/i
const fence = '```'

export function suggestFollowUp(question: string): string | undefined {
  if (twoSum.test(question)) return 'What about duplicates?'
  if (disagreement.test(question)) return 'How could I strengthen the result?'
  return undefined
}

function codingExample({ language, mode }: AssistRequest): string {
  if (mode === 'hint') {
    return [
      '### Two Sum · Hint',
      'For each value, ask which number would complete the target. What structure lets you check whether you have already passed that number?',
      'Try **[3, 3]** with target **6**. Decide when to store the current index so the two entries stay distinct.',
    ].join('\n\n')
  }

  const { syntax, code } = solutions[language]
  const sections = [
    '### Two Sum',
    'Use a hash map to find the matching value in one pass.',
    '#### Approach',
    'Scan from left to right. For each value, look up **target − value** among the values already seen. Return the stored index and the current index on a match. Otherwise, remember the current value and its index.',
    '#### Implementation',
    [fence + syntax, code, fence].join('\n'),
    '#### Complexity',
    '**O(n)** expected time and **O(n)** extra space.',
    '#### Edge cases',
    '- Look up the complement before inserting the current value. This keeps indices distinct and still allows duplicates.\n- Negative numbers and zero work with the same lookup.\n- Return an empty array when there is no pair.',
  ]
  if (mode === 'full_solution') {
    sections.push(
      '#### Worked example',
      'For **[2, 7, 11, 15]** with target **9**, store **2 → 0** first. At **7**, the complement is **2**, so return **[0, 1]**.',
    )
  }
  return sections.join('\n\n')
}

function behavioralExample({ mode }: AssistRequest): string {
  if (mode === 'hint') {
    return [
      '### Structure your answer with STAR',
      '- **Situation** — Describe the disagreement and what was at stake.\n- **Task** — Explain your role in reaching a decision.\n- **Action** — Identify what you personally did to hear both sides and move forward.\n- **Result** — State what changed and what you learned.',
      'Pick one specific disagreement. Spend most of your answer on what you did.',
    ].join('\n\n')
  }

  const sections = [
    '### Handling a disagreement',
    'Here is a fictional example using the **STAR** structure. Substitute details from your own experience.',
    '- **Situation** — My teammate and I disagreed about whether to refactor a flaky service before a release.\n- **Task** — I owned the release checklist and needed a plan that reduced risk while keeping the deadline.\n- **Action** — I asked my teammate to identify the highest-risk failure, pulled the last month of incident reports, and suggested fixing that path first. We wrote down what the follow-up refactor would cover.\n- **Result** — We shipped on schedule, and the specific failure did not recur during the next two release cycles.',
  ]
  if (mode === 'full_solution') {
    sections.push('**Reflection** — I now agree on the success criteria with my teammate before debating solutions.')
  }
  return sections.join('\n\n')
}

export function getFixture(request: AssistRequest): string {
  const { image, history, mode, question } = request
  const priorQuestion = history.findLast((message, index) =>
    message.role === 'user' && history[index + 1]?.role === 'assistant' &&
    (twoSum.test(message.content) || disagreement.test(message.content)),
  )?.content
  const attachmentNote = image
    ? '**Image attached.** This demo uses prepared responses for image prompts.\n\n'
    : ''

  if (priorQuestion) {
    if (twoSum.test(priorQuestion) && duplicateFollowUp.test(question)) {
      const example = mode === 'hint'
        ? 'For **[3, 3]** and target **6**, pause at the second **3**. Which index is already in the map at that point?'
        : 'For **[3, 3]** and target **6**, store the first **3** at index **0**. The second **3** finds that earlier entry and returns **[0, 1]**. With only one **3**, the lookup finds nothing because it happens before insertion.'
      return '### Duplicates in Two Sum\n\n' + example
    }
    if (disagreement.test(priorQuestion) && behavioralFollowUp.test(question)) {
      return [
        '### Strengthening the result',
        'Focus on what changed after the disagreement. The team shipped on schedule, and the specific failure did not recur during the next two release cycles.',
        'For your own story, use an outcome you can substantiate. If you have no exact metric, describe what changed and over what time period.',
      ].join('\n\n')
    }
  }

  if (twoSum.test(question)) return attachmentNote + codingExample(request)
  if (disagreement.test(question)) return attachmentNote + behavioralExample(request)

  return [
    attachmentNote + '### A starting point for practice',
    'This offline demo has prepared examples for **Two Sum** and **a disagreement with a teammate**. You can load either from the question panel.',
    '- For a coding prompt, restate the problem, confirm the constraints, and trace a small example.\n- For a behavioral prompt, outline the situation, your task, the action you took, and the result.',
  ].join('\n\n')
}
