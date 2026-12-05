import NumberFlow, { useIsSupported, type NumberFlowProps } from "@number-flow/react";

export function AnimatedNumber({ value, format }: { value: number; format?: NumberFlowProps["format"] }) {
  const supported = useIsSupported();
  if (!supported) {
    return <span className="animated-number">{new Intl.NumberFormat("fr-CA", format).format(value)}</span>;
  }
  return <NumberFlow className="animated-number" value={value} locales="fr-CA" format={format} respectMotionPreference />;
}
