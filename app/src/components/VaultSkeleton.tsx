export function VaultSkeleton() {
  return (
    <section className="card" aria-busy="true" aria-label="Загрузка данных vault">
      <div className="skel skel-title" />
      <div className="stats" style={{ marginTop: 14 }}>
        {[1, 2, 3, 4, 5, 6].map((i) => (
          <div key={i}>
            <div className="skel skel-label" />
            <div className="skel skel-val" />
          </div>
        ))}
      </div>
    </section>
  );
}

