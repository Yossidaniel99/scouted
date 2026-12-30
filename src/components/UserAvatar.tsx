export function UserAvatar({
  src,
  name,
  size = 32,
}: {
  src: string;
  name: string;
  size?: number;
}) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt=""
      width={size}
      height={size}
      style={{
        width: size,
        height: size,
        borderRadius: "50%",
        objectFit: "cover",
        background: "#11151d",
        border: "1px solid rgba(255,255,255,0.14)",
        display: "block",
        flex: "0 0 auto",
      }}
      title={name}
    />
  );
}
