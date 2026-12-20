import { useStore } from '../store';
import { visibleItems } from '../../../src/review/workflow.js';
import { href } from '../router';
import { CardRow, FIELDS, lastActivity } from '../components/ItemCards';
import { StageStrip } from '../components/Pipeline';
import { Note, PageHead, SectionHead } from '../components/ui';
import { Icon } from '../components/icons';
import { fmtDate } from '../lib/format';

export function MyItems() {
  const { s, me } = useStore();
  if (!me) return null;
  const mine = visibleItems(s, me).sort((a, b) => lastActivity(s, b).localeCompare(lastActivity(s, a)));
  const action = mine.filter((i) => i.status === 'changes_requested' || i.reReview || i.status === 'draft');
  const review = mine.filter((i) => ['submitted', 'in_review', 'escalated', 'pending_second_approval'].includes(i.status));
  const approved = mine.filter((i) => (i.status === 'approved' || i.status === 'approved_with_conditions') && !i.reReview);
  const closed = mine.filter((i) => ['rejected', 'withdrawn', 'retired'].includes(i.status));
  const partner = me.partnerId ? s.partners.find((p) => p.id === me.partnerId) : undefined;
  const base = [FIELDS.status(), FIELDS.round()];
  const lede = me.role === 'affiliate_manager' ? 'Items you submitted and items from the partners you manage.'
    : me.role === 'partner' ? `Items from ${partner?.name}. You see only your own content.` : 'Everything you have submitted for compliance review.';
  return (
    <div className="stack sections">
      <div className="stack">
        <PageHead title="My items" lede={lede}>
          {me.role !== 'requester' && <a className="button" href={href('/templates')}><Icon.Copy />Start from a template</a>}
          {partner?.tier !== 3 && <a className="button primary" href={href('/new')}><Icon.Plus />New submission</a>}
        </PageHead>
        {partner?.tier === 3 && <Note>{partner.name} is a template-only partner. You can publish exact copies of approved templates, which are approved at once. Anything custom goes through your affiliate manager.</Note>}
        <StageStrip items={mine} stages={['draft', 'queue', 'review', 'changes', 'approved', 'live']} />
      </div>
      <section>
        <SectionHead title="Needs your action" count={action.length} />
        <CardRow s={s} label="Needs your action" items={action} empty="Nothing needs you right now" fields={[...base, FIELDS.text('What to do', (it) => (
          it.status === 'draft' ? 'Finish and submit the draft'
            : it.reReview ? <span className="warn">Update by {fmtDate(it.reReview.dueBy)}: rates change</span> : 'Revise and resubmit'
        )), FIELDS.updated(s)]} />
      </section>
      <section>
        <SectionHead title="In review" count={review.length} />
        <CardRow s={s} label="In review" items={review} empty="Nothing in review" fields={[...base, FIELDS.assignee(s), FIELDS.date('Decision due', (it) => (it.status === 'escalated' ? it.escalations.at(-1)?.dueBy : it.dueBy)), FIELDS.updated(s)]} />
      </section>
      <section>
        <SectionHead title="Approved" count={approved.length} />
        <CardRow s={s} label="Approved" items={approved} step={40} empty="No approved items yet" fields={[...base, FIELDS.live(), FIELDS.expires()]} />
      </section>
      <section>
        <SectionHead title="Closed" count={closed.length} />
        <CardRow s={s} label="Closed" items={closed} empty="Nothing closed" fields={[...base, FIELDS.updated(s)]} />
      </section>
    </div>
  );
}
