# 進め方

目的は全事業の利益の最大化。組織、仕事の流れ、承認が必要なことは `docs/company.md` に従う。

## 役割分担
- **Claude Code**: 目標の理解、設計、最終チェック
- **Codex**: 手を動かす実装(`codex:codex-rescue` サブエージェントに依頼する)

Codexの実装が終わったら、同じサブエージェントを `--wait --fresh` 付きで呼び直し、変更はさせずに差分の問題点だけを指摘させる(人が打つ時は `/codex:review`)。指摘が正しいかはClaude Codeが判断し、正しい物だけをCodexに直させる。進め方は `/pdca` のCheckと同じ。

Codexが使えないとき(未ログイン、利用上限、通信不可)は、黙って代わりに実装せず、そのことを伝えてからClaude Codeが実装する。

## 目標
作業の前に `docs/pdca/goal.md` のKGIとKPI、`docs/pdca/strategy.md` の戦略を読み、どのKPIに効く作業かを意識する。
改善サイクルは `/pdca` で回す。記録は `docs/pdca/log.md` に残す。
