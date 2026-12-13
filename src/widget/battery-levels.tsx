/* eslint-disable react-native/no-inline-styles -- Widget styles are serialized. */
import React from 'react';
import {FlexWidget, SvgWidget, TextWidget} from 'react-native-android-widget';
import {caseGlyph} from '@/icons/widget';
import type {batteryLevels} from '@/shared/battery';

export function WidgetBatteryLevels({
  levels,
  width,
  height,
}: {
  levels: ReturnType<typeof batteryLevels>;
  width: number;
  height: number;
}) {
  const compact = width < 220 || height < 38;
  const gap = compact ? 4 : 12;
  const column = Math.max(1, Math.floor((width - gap * 2) / 3));
  const badgeSize = Math.max(
    1,
    Math.min(compact ? 14 : 22, height - 6, Math.floor(column / 3)),
  );
  const trackHeight = height <= 24 ? 4 : 6;
  const green = '#86efac';
  return (
    <FlexWidget
      style={{
        width: 'match_parent',
        height,
        flexDirection: 'row',
        justifyContent: 'center',
        flexGap: gap,
      }}
    >
      {levels.map(({kind, badge, fraction, value}) => {
        const isCase = kind === 'case';
        const inset = isCase ? 1 : 0;
        const fill = Math.round(
          Math.max(0, column - 2 * inset) * (fraction ?? 0),
        );
        return (
          <FlexWidget
            key={kind}
            style={{width: column, height, justifyContent: 'space-between'}}
          >
            <FlexWidget
              style={{
                width: column,
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'center',
                flexGap: compact ? 2 : 5,
              }}
            >
              {badge ? (
                <FlexWidget
                  style={{
                    height: badgeSize,
                    width: badgeSize,
                    borderRadius: badgeSize / 2,
                    borderWidth: 1,
                    borderColor: green,
                    justifyContent: 'center',
                    alignItems: 'center',
                  }}
                >
                  <TextWidget
                    text={badge}
                    style={{
                      fontSize: compact ? 9 : 12,
                      fontWeight: 'bold',
                      color: green,
                    }}
                  />
                </FlexWidget>
              ) : (
                <SvgWidget
                  svg={caseGlyph(badgeSize, green)}
                  style={{width: badgeSize, height: badgeSize}}
                />
              )}
              <TextWidget
                text={value}
                maxLines={1}
                style={{
                  fontSize: compact ? 10 : 14,
                  color: '#dcfce7',
                  fontWeight: 'bold',
                }}
              />
            </FlexWidget>
            <FlexWidget
              style={{
                width: column,
                height: trackHeight,
                padding: inset,
                borderWidth: inset,
                borderColor: green,
                borderRadius: trackHeight / 2,
                backgroundColor: isCase ? '#052e16' : '#14532d',
              }}
            >
              {fill > 0 && (
                <FlexWidget
                  style={{
                    width: fill,
                    height: trackHeight - inset * 2,
                    borderRadius: trackHeight / 2,
                    backgroundColor: '#4ade80',
                  }}
                />
              )}
            </FlexWidget>
          </FlexWidget>
        );
      })}
    </FlexWidget>
  );
}
