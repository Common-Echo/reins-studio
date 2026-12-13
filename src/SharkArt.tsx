const sharkClosed = `${import.meta.env.BASE_URL}shark-closed.png`;
const sharkOpen = `${import.meta.env.BASE_URL}shark-open.png`;

export function PlayheadShark({ swimming = false }: { swimming?: boolean }) {
  return (
    <span
      className={`playhead-shark${swimming ? ' swimming' : ''}`}
      role="img"
      aria-label="Great white shark swimming right"
    >
      <img className="shark-frame shark-closed" src={sharkClosed} alt="" draggable={false}/>
      <img className="shark-frame shark-open" src={sharkOpen} alt="" draggable={false}/>
    </span>
  );
}