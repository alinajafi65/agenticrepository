import { useEffect, useState } from 'react';

interface BookJacketCoverProps {
  src?: string;
  title: string;
  author: string;
  className?: string;
  layout?: 'portrait' | 'landscape';
}

export default function BookJacketCover({
  src,
  title,
  author,
  className = '',
  layout = 'portrait',
}: BookJacketCoverProps) {
  const [imageFailed, setImageFailed] = useState(!src);
  const aspectClass = layout === 'landscape' ? 'aspect-video' : 'aspect-[3/4]';

  useEffect(() => {
    setImageFailed(!src);
  }, [src]);

  if (src && !imageFailed) {
    return (
      <img
        src={src}
        alt={`Cover for ${title}`}
        onError={() => setImageFailed(true)}
        className={`w-full ${aspectClass} ${
          layout === 'landscape' ? 'object-cover' : 'object-contain'
        } rounded-lg border border-[#E3E6EC] bg-[#F6F7F9] ${className}`}
      />
    );
  }

  return (
    <div
      role="img"
      aria-label={`Book jacket for ${title} by ${author}`}
      className={`relative flex ${aspectClass} w-full flex-col items-center justify-between overflow-hidden rounded-lg border border-[#D8C8A5] bg-[radial-gradient(ellipse_at_top,_#677D69,_#263B3A_58%,_#172A2A)] px-5 py-6 text-center text-[#F6EBD4] shadow-inner ${className}`}
    >
      <span className="w-full border-y border-[#D4B97D]/70 py-2 font-serif text-[10px] uppercase tracking-[0.3em] text-[#E4CC98]">
        A Literary Classic
      </span>
      <div className="my-auto flex flex-col items-center gap-3">
        <span className="font-serif text-[clamp(1.05rem,3vw,2rem)] font-semibold leading-tight">
          {title}
        </span>
        <span className="h-px w-12 bg-[#D4B97D]" />
        <span className="font-serif text-sm italic text-[#E4CC98]">{author}</span>
      </div>
      <span className="font-serif text-[9px] uppercase tracking-[0.24em] text-[#D8C8A5]">
        Classic Edition
      </span>
    </div>
  );
}
