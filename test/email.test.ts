import { describe, expect, it } from 'vitest';
import { findIds, linkEmails, stripQuoted, type ParsedEmail } from '../src/import/email.js';
import { item, ref } from './helpers.js';

const mail = (over: Partial<ParsedEmail>): ParsedEmail => ({
  file: 'x.eml', relPath: 'x.eml', from: 'someone@clearpath.example', to: [], subject: '', body: '', ...over,
});

describe('email linking', () => {
  it('matches whole IDs only', () => {
    expect(findIds('Re: 2025-0101 and 2025-01011', ['2025-0101', '2025-0102'])).toEqual(['2025-0101']);
  });

  it('links by subject, body, reply thread and manual file, never by guesswork', () => {
    const items = [item({ id: '2025-0101', reviewer: 'Priya Shah' }), item({ id: '2025-0102' }), item({ id: '2025-0103' })];
    const emails = [
      mail({ file: 'a.eml', messageId: '<a@x>', subject: 'Review 2025-0101', from: 'marketing-compliance@clearpath.example' }),
      mail({ file: 'b.eml', messageId: '<b@x>', subject: 'Re: your ad', inReplyTo: '<a@x>', fromName: 'Priya Shah', body: 'Add the APR range.' }),
      mail({ file: 'c.eml', subject: 'Question', body: 'About 2025-0102, see attached.' }),
      mail({ file: 'd.eml', subject: 'Following up', body: 'Any update?' }),
      mail({ file: 'e.eml', subject: 'Similar to 2025-01033?', body: 'nope' }),
    ];
    const { unlinked } = linkEmails(emails, items, ref.company, 'email_file,item_id\nd.eml,2025-0103\n');
    expect(items[0].emails.map((e) => [e.file, e.linkedBy, e.isCompliance])).toEqual([
      ['a.eml', 'id_in_subject', true],
      ['b.eml', 'reply_thread', true],
    ]);
    expect(items[1].emails.map((e) => e.linkedBy)).toEqual(['id_in_body']);
    expect(items[2].emails.map((e) => e.linkedBy)).toEqual(['manual']);
    expect(unlinked).toEqual(['e.eml']);
  });

  it('drops quoted history so earlier rounds are not counted twice', () => {
    const body = 'Looks good now, approved.\n\nOn Tue, Priya wrote:\n> Please add the APR range.';
    expect(stripQuoted(body)).toBe('Looks good now, approved.');
  });
});
