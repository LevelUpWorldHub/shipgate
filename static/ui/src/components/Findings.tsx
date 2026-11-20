import type { Finding } from '../../../../src/domain/types';

export function Findings({ title, items }: { title: string; items: Finding[] }) {
  if (items.length === 0) return null;
  return (
    <section>
      <h3 className="eyebrow">{title}</h3>
      <ul className="findings">
        {items.map((item) => (
          <li key={item.id} data-testid={`finding-${item.code}`}>
            <span className={item.points > 0 ? 'pts' : 'pts note'}>{item.points > 0 ? `−${item.points}` : 'note'}</span>
            <div>
              <strong>{item.title}</strong>
              <p>{item.detail}</p>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
