const bowImage = `${import.meta.env.BASE_URL}rein-bow.png`;

export function RibbonBow({ className = '' }: { className?: string }) {
  return <img className={className} src={bowImage} alt="" aria-hidden="true" draggable={false}/>;
}