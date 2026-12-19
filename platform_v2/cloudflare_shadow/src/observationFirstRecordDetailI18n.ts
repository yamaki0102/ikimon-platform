export type ObservationRecordLang = "ja" | "en" | "es" | "pt-br";

export type ObservationFirstRecordDetailCopy = {
  documentSuffix: string;
  back: string;
  menu: string;
  records: string;
  home: string;
  language: string;
  media: string;
  enlargePhoto: string;
  zoomActual: string;
  zoomFit: string;
  closeZoom: string;
  openVideo: string;
  openAudio: string;
  mediaNavigation: string;
  natureRecord: string;
  publicLocation: string;
  visibility: Record<"public" | "limited" | "private", string>;
  edit: string;
  share: string;
  updatedNotice: string;
  found: string;
  aiFound: string;
  aiSectionLabel: string;
  aiFeedbackTitle: string;
  aboutRecord: string;
  aiGeneratedNote: string;
  aiGeneratedTitleAndNote: string;
  aiGeneratedExplanationNote: string;
  aiGeneratedEnvironmentNote: string;
  editTitle: string;
  saveTitle: string;
  cancelTitle: string;
  resetTitle: string;
  roleRecorderConfirmed: string;
  roleOtherPerson: string;
  roleOtherPeopleCount: string;
  aiNextPhotoTitle: string;
  aiPageFooterNote: string;
  locationBlurred: string;
  locationCustodyNote: string;
  foundTitle: string;
  statusConfirmed: string;
  statusProposed: string;
  statusAiRead: string;
  statusUnknown: string;
  roleOtherConfirmed: string;
  captureInfoAudio: string;
  capturedAtAudio: string;
  photoWithheldSpecies: string;
  audioWithheldSpecies: string;
  hiddenSpeciesLabel: string;
  recordClosing: string;
  signupBandText: string;
  signupBandLink: string;
  fixName: string;
  editReading: string;
  suggestReading: string;
  recordSettings: string;
  loginCta: string;
  loginCtaNote: string;
  photoCounter: string;
  photoCountSuffix: string;
  pendingPhotos: string;
  photoOrientation: string;
  previousPhoto: string;
  nextPhoto: string;
  linkSpecies: string;
  linkRegion: string;
  linkPlace: string;
  linksLabel: string;
  rotatePhotoRight: string;
  rotatePhotoLeft: string;
  replacePhoto: string;
  replacePhotoNote: string;
  replacingPhoto: string;
  recordOfDate: string;
  recordUntitled: string;
  readingDetails: string;
  environmentChipValues: Record<string, string>;
  sceneRowLabels: Record<string, string>;
  learning: string;
  aiCandidate: string;
  communityProposalAvailable: string;
  awaitingSubjectName: string;
  candidateTemplate: string;
  openDetails: string;
  openAll: string;
  recordName: string;
  photoCandidate: string;
  distinguishingPoints: string;
  whyDistinguishing: string;
  whyStoppedAtRank: string;
  whyMore: string;
  whyLess: string;
  shootingAdvice: string;
  compareCandidates: string;
  compareCandidatesLead: string;
  candidateEvidence: string;
  candidateUncertainty: string;
  likelyHigh: string;
  likelyMid: string;
  likelyLow: string;
  similarPhotosHidden: string;
  proposals: string;
  proposeName: string;
  proposedName: string;
  proposalNote: string;
  saveProposal: string;
  loginToPropose: string;
  acceptName: string;
  placeSummary: string;
  photoInference: string;
  sceneFound: string;
  sceneFoundVideo: string;
  placeTypeField: string;
  notDetected: string;
  notAssessable: string;
  sceneElements: Record<string, string>;
  previousChange: string;
  comparedWith: string;
  approximateLocation: string;
  exactLocationPrivate: string;
  environmentFields: Record<"contact_surface" | "surrounding_cover" | "environment_condition" | "human_change", string>;
  environmentValues: Record<string, string>;
  environmentHeadlines: Record<string, string>;
  note: string;
  manage: string;
  manageLead: string;
  addSubject: string;
  subjectName: string;
  subjectNameExample: string;
  subjectType: string;
  context: string;
  add: string;
  subjectTypes: Record<"unknown_subject" | "organism" | "group" | "trace" | "sound" | "pet", string>;
  contexts: Record<"unknown" | "wild" | "pet" | "captive" | "cultivated", string>;
  separateSubject: string;
  separateName: string;
  separate: string;
  notVisible: string;
  restore: string;
  combineWith: string;
  combine: string;
  assignMedia: string;
  assignMediaLead: string;
  assign: string;
  receiveProposals: string;
  pauseProposals: string;
  visibilitySettings: string;
  visibilityLead: string;
  saveVisibility: string;
  captureInfo: string;
  capturedAt: string;
  place: string;
  scope: string;
  mediaCount: string;
  photo: string;
  video: string;
  audio: string;
  related: string;
  relatedRecord: string;
  protectedLocation: string;
  publicationReturnTitle: string;
  publicationReview: string;
  publicationReviewNotReviewed: string;
  publicationReviewApproved: string;
  publicationReviewChangesRequested: string;
  publicationReviewHeld: string;
  publicationReviewRejected: string;
  publicationReviewWithdrawn: string;
  publicationEligibility: string;
  publicationNotReady: string;
  publicationEligible: string;
  publicationPublished: string;
  publicationExcluded: string;
  publicationDestinations: string;
  publicationDestinationMiyakoda: string;
  publicationConfigured: string;
  publicationReadBack: string;
  publicationProductionReadonly: string;
  publicationPolicyVersion: string;
  publicationExclusion: string;
  publicationExclusionRecordNotPublic: string;
  publicationExclusionReviewNotApproved: string;
  publicationExclusionDestinationNotConfigured: string;
  publicationExclusionConsentRequired: string;
  publicationExclusionMinorUnknown: string;
  publicationExclusionGuardianUnknown: string;
  publicationExclusionGuardianWithdrawn: string;
  publicationExclusionWithdrawn: string;
  publicationExclusionDefault: string;
};

const ja: ObservationFirstRecordDetailCopy = {
  documentSuffix: "ZUKAN", back: "戻る", menu: "メニュー", records: "記録を見る", home: "ホーム", language: "言語",
  media: "写真・動画・音", enlargePhoto: "写真を大きく見る", zoomActual: "原寸で拡大", zoomFit: "全体表示", closeZoom: "閉じる", openVideo: "動画を開く", openAudio: "音声を開く", mediaNavigation: "メディアを切り替える",
  natureRecord: "自然の記録", publicLocation: "安全な場所", visibility: { public: "公開", limited: "限定公開", private: "非公開" }, aiFeedbackTitle: "AIのコメント", aboutRecord: "この記録について", aiGeneratedNote: "この文章はAIが作成しました", aiGeneratedTitleAndNote: "題名とこの文章はAIが作成しました", aiGeneratedExplanationNote: "この説明はAIが作成しました", aiGeneratedEnvironmentNote: "この場所のようすはAIが読み取りました", editTitle: "題名を編集", saveTitle: "保存", cancelTitle: "取り消す", resetTitle: "自動の題名に戻す", roleRecorderConfirmed: "記録した人が確認", roleOtherConfirmed: "ほかの人が確認", roleOtherPerson: "ほかの人", roleOtherPeopleCount: "ほかの人 {count}人", aiNextPhotoTitle: "次に撮るとよい写真", aiPageFooterNote: "確認の印がない名前と場所のようすは、AIが推定したものです。",
  locationBlurred: "位置はぼかしています", locationCustodyNote: "詳しい位置は、生きものの保全と場所のプライバシーのため公開していません。詳しい位置情報はZUKAN（IKIMON株式会社）が保管しています。研究・保全・行政の目的で必要な場合は、画面右下の「報告・要望」からご連絡ください。生きものへの影響を見て、提供できるかどうかと範囲をお答えします。", foundTitle: "見つかったもの", statusConfirmed: "確認済み", statusProposed: "未確認", statusAiRead: "AIの候補・未確認", statusUnknown: "名前は不明", fixName: "名前を直す", editReading: "名前と場所のようすを直す", suggestReading: "名前や場所のようすを提案する", recordSettings: "この記録の設定", loginCta: "ログインする", loginCtaNote: "ログインすると、名前の提案や、自分の記録ができます", photoCounter: "写真 {n} / {total}", photoCountSuffix: "写真 {total}枚", pendingPhotos: "写真を送信中です（{n}枚）。この端末に残っています。", photoOrientation: "写真の向き", previousPhoto: "前の写真", nextPhoto: "次の写真", linkSpecies: "{name}のページ", linkRegion: "{area}の生きもの", linkPlace: "{place}", linksLabel: "関連ページ", rotatePhotoRight: "右に回す", rotatePhotoLeft: "左に回す", replacePhoto: "写真を変える", replacePhotoNote: "写真を変えると、前の写真には戻せません。", replacingPhoto: "変えています…", recordOfDate: "{m}月{d}日の記録", recordUntitled: "新しい記録", readingDetails: "名前と場所のようすの詳細",
  environmentChipValues: { artificial: "人工の面", low_grass: "低い草", trees_shrubs: "木の茂み", soil: "土の面", sunny: "日が当たっている", mowing: "草刈りの跡" }, sceneRowLabels: { low_grass: "草むら", urban: "建物" },
  edit: "編集", share: "共有", updatedNotice: "変更を記録しました。", found: "この記録で見つかったもの", aiFound: "候補", aiSectionLabel: "AIの見立て", learning: "わかること", aiCandidate: "候補", communityProposalAvailable: "名前の提案があります", awaitingSubjectName: "名前はこれから", candidateTemplate: "{name}かもしれません",
  openDetails: "詳しく見る", openAll: "すべて見る", recordName: "この記録の名前", photoCandidate: "写真からの候補",
  distinguishingPoints: "見分けるポイント", whyMore: "続きを見る", whyLess: "閉じる", whyDistinguishing: "見分けた点", whyStoppedAtRank: "ここまでにした理由", shootingAdvice: "もう少し詳しく調べるには", compareCandidates: "似ている候補との比較", compareCandidatesLead: "写真から見える特徴と、まだ確認できない点を並べています。", candidateEvidence: "手がかり", candidateUncertainty: "未確認", likelyHigh: "可能性 高", likelyMid: "可能性 中", likelyLow: "可能性 低", similarPhotosHidden: "似た写真{count}枚は1枚にまとめて表示しています。元の写真は削除されていません。", proposals: "名前の提案", proposeName: "名前を提案する",
  proposedName: "名前", proposalNote: "根拠・補足", saveProposal: "提案を記録", loginToPropose: "ログインして名前を提案する", acceptName: "この名前を採用",
  placeSummary: "この場所のようす", photoInference: "写真から読み取った候補です", sceneFound: "この写真から見つかったもの", sceneFoundVideo: "この動画から見つかったもの", placeTypeField: "場所の種類", notDetected: "この写真では、場所や周囲のようすが記録されています。", notAssessable: "この写真だけでは、生きものの姿を判断できませんでした。",
  sceneElements: { water: "水面", low_grass: "低い草地", trees_shrubs: "樹木・低木", bare_ground: "地面", built_surface: "舗装・構造物", soil: "土", plant: "植物", rock: "岩・石", artificial: "人工物", urban: "住宅・建物", coast: "海岸", wetland: "湿地" },
  previousChange: "前の記録との変化", comparedWith: "{name}の記録と比較", approximateLocation: "位置はぼかして表示", exactLocationPrivate: "正確な場所は非公開",
  environmentFields: { contact_surface: "地面・接しているもの", surrounding_cover: "周囲", environment_condition: "環境", human_change: "人の影響" },
  environmentValues: {
    grassland_urban_edge: "草地と市街地の境界", urban: "市街地", woodland: "林の中", water_edge: "水辺", wetland: "湿地", coast: "海岸",
    soil_gravel_litter: "土・礫・枯れ草", soil: "土", plant: "植物", water: "水面・水中", rock: "岩・石", artificial: "人工物",
    low_grass: "低い草地", trees_shrubs: "樹木・低木", bare_ground: "裸地", snow: "雪", built_surface: "舗装・構造物",
    open_dry: "開けて乾き気味", sunny: "日当たり", shaded: "日陰", wet: "湿り気あり", flowing: "流れあり", windy: "風あり",
    trampling_mowing: "踏圧・草刈り跡", mowing: "草刈り", trampling: "踏圧", planting: "植栽・管理", construction: "造成・工事", release: "放流・放逐", none_visible: "目立つ変化なし"
  },
  environmentHeadlines: { grassland_urban_edge: "草地と市街地の境界", urban: "市街地", woodland: "林の中", water_edge: "水辺", wetland: "湿地", coast: "海岸" },
  note: "写真メモ", manage: "記録に情報を追加", manageLead: "見つけた生きものや、環境、気づき、写真の整理を追加できます。", addSubject: "写っている対象を追加", subjectName: "対象の呼び名", subjectNameExample: "例：葉の上の幼虫",
  subjectType: "対象の種類", context: "環境", add: "追加する", subjectTypes: { unknown_subject: "写っているもの", organism: "生きもの", group: "複数の生きもの", trace: "痕跡", sound: "音", pet: "ペット" },
  contexts: { unknown: "未設定", wild: "野外", pet: "ペット", captive: "飼育", cultivated: "栽培" },
  separateSubject: "別の対象として分ける", separateName: "分ける対象の呼び名", separate: "分ける", notVisible: "この対象は写っていない", restore: "この対象を戻す",
  combineWith: "まとめる対象", combine: "別の対象とまとめる", assignMedia: "写真を対象へ割り当てる", assignMediaLead: "写真・動画・音と対象の関係を整理できます。", assign: "割り当てる",
  receiveProposals: "名前の提案を受け付ける", pauseProposals: "名前の提案を停止する", visibilitySettings: "公開範囲", visibilityLead: "公開すると、位置をぼかした記録がみんなの記録に加わります。", saveVisibility: "公開範囲を保存", captureInfo: "撮影情報", captureInfoAudio: "録音情報", capturedAt: "撮影日時", capturedAtAudio: "録音日時", place: "場所", scope: "公開範囲", mediaCount: "メディア",
  photo: "写真", video: "動画", audio: "音声", related: "近くの記録", relatedRecord: "近くの自然の記録", protectedLocation: "位置情報は公開範囲に合わせて保護されています", photoWithheldSpecies: "写真は、種の保護のため公開していません", audioWithheldSpecies: "音声は、種の保護のため公開していません", hiddenSpeciesLabel: "（種の名前は伏せています）", recordClosing: "この記録はここまで", signupBandText: "記録を残すには、アカウントが必要です", signupBandLink: "アカウントを作る",
  publicationReturnTitle: "公開の戻り値", publicationReview: "人によるReview", publicationReviewNotReviewed: "まだReviewされていません", publicationReviewApproved: "Review済み・承認", publicationReviewChangesRequested: "修正依頼", publicationReviewHeld: "保留", publicationReviewRejected: "却下", publicationReviewWithdrawn: "撤回",
  publicationEligibility: "公開状態", publicationNotReady: "まだ公開準備中", publicationEligible: "公開の権利条件を確認済み（公開先の掲載は未確認）", publicationPublished: "公開確認済み", publicationExcluded: "公開対象外", publicationDestinations: "公開先", publicationDestinationMiyakoda: "浜松・都田", publicationConfigured: "公開先は設定済み（この記録の掲載は未確認）", publicationReadBack: "公開確認済み", publicationProductionReadonly: "production Feed（読み取り専用）", publicationPolicyVersion: "ポリシー版", publicationExclusion: "除外理由", publicationExclusionRecordNotPublic: "記録が公開範囲ではありません", publicationExclusionReviewNotApproved: "人によるReviewの承認がありません", publicationExclusionDestinationNotConfigured: "公開先が設定されていません", publicationExclusionConsentRequired: "この公開先への同意がありません", publicationExclusionMinorUnknown: "未成年者区分を確認できません", publicationExclusionGuardianUnknown: "保護者権限を確認できません", publicationExclusionGuardianWithdrawn: "保護者同意が撤回されています", publicationExclusionWithdrawn: "記録または公開同意が撤回されています", publicationExclusionDefault: "必要な公開条件を満たしていません"
};

const en: ObservationFirstRecordDetailCopy = {
  ...ja,
  locationBlurred: "Location is blurred", locationCustodyNote: "Exact locations are not published, to protect wildlife and the privacy of places. ZUKAN (IKIMON Inc.) keeps the detailed location information. If you need it for research, conservation or public administration, contact us via \"Report / Request\" at the bottom right of this page. We will consider the impact on the species and reply on whether and how much can be shared.", foundTitle: "Found here", statusConfirmed: "Confirmed", statusProposed: "Unconfirmed", statusAiRead: "AI candidate · unconfirmed", statusUnknown: "Name unknown", fixName: "Edit name", editReading: "Edit name and place details", suggestReading: "Suggest a name or place details", recordSettings: "Record settings", loginCta: "Log in", loginCtaNote: "Log in to suggest names or add your own records", photoCounter: "Photo {n} / {total}", photoCountSuffix: "{total} photos", pendingPhotos: "{n} photo(s) still sending. They are kept on this device.", photoOrientation: "Photo orientation", previousPhoto: "Previous photo", nextPhoto: "Next photo", linkSpecies: "{name} species page", linkRegion: "Wildlife in {area}", linkPlace: "{place}", linksLabel: "Related pages", rotatePhotoRight: "Rotate right", rotatePhotoLeft: "Rotate left", replacePhoto: "Replace photo", replacePhotoNote: "Once replaced, the previous photo cannot be restored.", replacingPhoto: "Replacing…", recordOfDate: "Record of {m}/{d}", recordUntitled: "New record", readingDetails: "Name and place details", environmentChipValues: {}, sceneRowLabels: {},
  documentSuffix: "ZUKAN", back: "Back", menu: "Menu", records: "Records", home: "Home", language: "Language",
  media: "Photos, video and sound", enlargePhoto: "View full-size photo", zoomActual: "Actual size", zoomFit: "Fit to screen", closeZoom: "Close", openVideo: "Open video", openAudio: "Open audio", mediaNavigation: "Choose media",
  natureRecord: "Nature record", publicLocation: "Safe location", visibility: { public: "Public", limited: "Limited", private: "Private" }, aiFeedbackTitle: "AI comment", aboutRecord: "About this record", aiGeneratedNote: "Generated by AI", aiGeneratedTitleAndNote: "Title and note generated by AI", aiGeneratedExplanationNote: "Explanation generated by AI", aiGeneratedEnvironmentNote: "Place conditions read by AI", editTitle: "Edit title", saveTitle: "Save", cancelTitle: "Cancel", resetTitle: "Reset to auto title", roleRecorderConfirmed: "Confirmed by recorder", roleOtherConfirmed: "Confirmed by another person", roleOtherPerson: "Another person", roleOtherPeopleCount: "{count} other people", aiNextPhotoTitle: "A photo that could help next", aiPageFooterNote: "Unconfirmed names and place conditions are estimated by AI.", edit: "Detailed edit", share: "Share", updatedNotice: "Changes saved.",
  found: "Found in this record", aiFound: "Candidates", aiSectionLabel: "AI assessment", learning: "What this can tell us", aiCandidate: "Candidate", communityProposalAvailable: "Name suggestions are available", awaitingSubjectName: "Name not yet decided", candidateTemplate: "Possibly {name}", openDetails: "View details", openAll: "View all", recordName: "Name for this record", photoCandidate: "Candidate from the photo",
  distinguishingPoints: "What to look for", whyMore: "Show more", whyLess: "Show less", whyDistinguishing: "What set it apart", whyStoppedAtRank: "Why it stops here", shootingAdvice: "A photo that could help", compareCandidates: "Compare similar candidates", compareCandidatesLead: "Visible clues are shown alongside what still needs checking.", candidateEvidence: "Clue", candidateUncertainty: "Not yet visible", likelyHigh: "Likely", likelyMid: "Possible", likelyLow: "Less likely", similarPhotosHidden: "{count} similar photos are represented by one image. The originals have not been deleted.", proposals: "Name suggestions", proposeName: "Suggest a name", proposedName: "Name", proposalNote: "Reason or note", saveProposal: "Save suggestion", loginToPropose: "Log in to suggest a name", acceptName: "Use this name",
  placeSummary: "About this place", photoInference: "Possibilities read from the photo", sceneFound: "Found in this photo", sceneFoundVideo: "Found in this video", placeTypeField: "Type of place", notDetected: "This photo records the place and its surroundings.", notAssessable: "This photo alone was not enough to assess whether an organism was visible.",
  sceneElements: { water: "Water surface", low_grass: "Low grass", trees_shrubs: "Trees and shrubs", bare_ground: "Ground", built_surface: "Paving and structures", soil: "Soil", plant: "Plants", rock: "Rock and stone", artificial: "Built objects", urban: "Homes and buildings", coast: "Coast", wetland: "Wetland" },
  previousChange: "Change since the previous record", comparedWith: "Compared with the record from {name}", approximateLocation: "Approximate location shown", exactLocationPrivate: "Exact location is private", environmentFields: { contact_surface: "Ground or surface", surrounding_cover: "Surroundings", environment_condition: "Conditions", human_change: "Human influence" },
  environmentValues: {
    grassland_urban_edge: "grassland and urban edge", urban: "urban area", woodland: "woodland", water_edge: "water's edge", wetland: "wetland", coast: "coast",
    soil_gravel_litter: "soil, gravel and leaf litter", soil: "soil", plant: "plant", water: "water", rock: "rock or stone", artificial: "built surface",
    low_grass: "low grass", trees_shrubs: "trees and shrubs", bare_ground: "bare ground", snow: "snow", built_surface: "paving or structures",
    open_dry: "open and fairly dry", sunny: "sunny", shaded: "shaded", wet: "damp", flowing: "flowing water", windy: "windy",
    trampling_mowing: "trampling or mowing", mowing: "mowing", trampling: "trampling", planting: "planting or maintenance", construction: "construction", release: "release", none_visible: "no obvious change"
  },
  environmentHeadlines: { grassland_urban_edge: "Grassland and urban edge", urban: "Urban area", woodland: "Woodland", water_edge: "Near water", wetland: "Wetland", coast: "Coast" },
  note: "Photo note", manage: "Add information to this record", manageLead: "Add organisms, environment details, notes, or organize the media.", addSubject: "Add something visible", subjectName: "Short name", subjectNameExample: "Example: larva on the leaf", subjectType: "Type", context: "Context", add: "Add",
  subjectTypes: { unknown_subject: "Something visible", organism: "Organism", group: "Group", trace: "Trace", sound: "Sound", pet: "Pet" }, contexts: { unknown: "Not set", wild: "Wild", pet: "Pet", captive: "Captive", cultivated: "Cultivated" },
  separateSubject: "Separate as another subject", separateName: "Name for the new subject", separate: "Separate", notVisible: "This subject is not visible", restore: "Restore this subject", combineWith: "Combine with", combine: "Combine subjects",
  assignMedia: "Assign media to subjects", assignMediaLead: "Organize how photos, video and sound support each subject.", assign: "Assign", receiveProposals: "Allow name suggestions", pauseProposals: "Pause name suggestions", visibilitySettings: "Visibility", visibilityLead: "Public records appear with an approximate location in community records.", saveVisibility: "Save visibility",
  captureInfo: "Capture information", captureInfoAudio: "Recording information", capturedAt: "Captured", capturedAtAudio: "Recorded at", place: "Place", scope: "Visibility", mediaCount: "Media", photo: "Photo", video: "Video", audio: "Audio", related: "Nearby records", relatedRecord: "Nearby nature record", protectedLocation: "Location is protected according to the sharing scope", photoWithheldSpecies: "Photos are not shown to protect the species.", audioWithheldSpecies: "Audio is not shown to protect the species.", hiddenSpeciesLabel: "(Species name withheld)", recordClosing: "That is all for this record", signupBandText: "An account is needed to save records", signupBandLink: "Create an account",
  publicationReturnTitle: "Publication return", publicationReview: "Human Review", publicationReviewNotReviewed: "Not reviewed yet", publicationReviewApproved: "Approved by Review", publicationReviewChangesRequested: "Changes requested", publicationReviewHeld: "On hold", publicationReviewRejected: "Rejected", publicationReviewWithdrawn: "Withdrawn", publicationEligibility: "Publication state", publicationNotReady: "Not ready for publication", publicationEligible: "Rights allow sharing (feed inclusion unverified)", publicationPublished: "Publication confirmed", publicationExcluded: "Excluded from publication", publicationDestinations: "Destinations", publicationDestinationMiyakoda: "Miyakoda, Hamamatsu", publicationConfigured: "Feed configured (this record's inclusion unverified)", publicationReadBack: "Publication confirmed", publicationProductionReadonly: "Production feed (read-only)", publicationPolicyVersion: "Policy version", publicationExclusion: "Exclusion reason", publicationExclusionRecordNotPublic: "The record is not public", publicationExclusionReviewNotApproved: "Human Review has not approved it", publicationExclusionDestinationNotConfigured: "No destination is configured", publicationExclusionConsentRequired: "Consent does not cover this destination", publicationExclusionMinorUnknown: "Minor status is unresolved", publicationExclusionGuardianUnknown: "Guardian authority is unresolved", publicationExclusionGuardianWithdrawn: "Guardian consent was withdrawn", publicationExclusionWithdrawn: "The record or publication consent was withdrawn", publicationExclusionDefault: "Required publication conditions are not met"
};

const es: ObservationFirstRecordDetailCopy = {
  ...en,
  publicationEligible: "Los derechos permiten compartirlo (sin confirmar su inclusión en el destino)",
  publicationConfigured: "Destino configurado (sin confirmar la inclusión de este registro)",
  publicationPolicyVersion: "Versión de la política",
  back: "Volver", menu: "Menú", records: "Registros", home: "Inicio", language: "Idioma", media: "Fotos, vídeo y sonido", enlargePhoto: "Ver foto ampliada", zoomActual: "Tamaño real", zoomFit: "Ajustar a pantalla", closeZoom: "Cerrar", openVideo: "Abrir vídeo", openAudio: "Abrir audio", mediaNavigation: "Cambiar contenido",
  natureRecord: "Registro de naturaleza", publicLocation: "Lugar seguro", visibility: { public: "Público", limited: "Limitado", private: "Privado" }, aiFeedbackTitle: "Sobre este registro", aboutRecord: "Sobre este registro", aiGeneratedNote: "Generado por IA", aiGeneratedTitleAndNote: "Título y nota generados por IA", aiGeneratedExplanationNote: "Explicación generada por IA", aiGeneratedEnvironmentNote: "Condiciones del lugar leídas por IA", editTitle: "Editar título", saveTitle: "Guardar", cancelTitle: "Cancelar", resetTitle: "Restaurar título automático", roleRecorderConfirmed: "Confirmado por quien registró", roleOtherConfirmed: "Confirmado por otra persona", roleOtherPerson: "Otra persona", roleOtherPeopleCount: "{count} personas más", aiNextPhotoTitle: "Una foto que podría ayudar", edit: "Edición detallada", share: "Compartir", updatedNotice: "Cambios guardados.",
  found: "Encontrado en este registro", aiFound: "Candidatos", aiSectionLabel: "Evaluación de IA", learning: "Lo que podemos saber", aiCandidate: "Candidato", communityProposalAvailable: "Hay propuestas de nombre", awaitingSubjectName: "Nombre pendiente", candidateTemplate: "Podría ser {name}", openDetails: "Ver detalles", openAll: "Ver todo", recordName: "Nombre de este registro", photoCandidate: "Candidato a partir de la foto",
  distinguishingPoints: "En qué fijarse", whyMore: "Ver más", whyLess: "Ver menos", whyDistinguishing: "Qué la distingue", whyStoppedAtRank: "Por qué se detiene aquí", shootingAdvice: "Una foto que podría ayudar", compareCandidates: "Comparar candidatos parecidos", compareCandidatesLead: "Se muestran las pistas visibles y lo que aún falta comprobar.", candidateEvidence: "Pista", candidateUncertainty: "Aún no visible", likelyHigh: "Probable", likelyMid: "Posible", likelyLow: "Poco probable", similarPhotosHidden: "{count} fotos parecidas se muestran mediante una sola imagen. Los originales no se han eliminado.", proposals: "Propuestas de nombre", proposeName: "Proponer un nombre", proposedName: "Nombre", proposalNote: "Motivo o nota", saveProposal: "Guardar propuesta", loginToPropose: "Inicia sesión para proponer un nombre", acceptName: "Usar este nombre",
  placeSummary: "Cómo es este lugar", photoInference: "Posibilidades observadas en la foto", sceneFound: "Encontrado en esta foto", sceneFoundVideo: "Encontrado en este vídeo", placeTypeField: "Tipo de lugar", notDetected: "Esta foto registra el lugar y su entorno.", notAssessable: "Esta foto por sí sola no permitió evaluar si había un ser vivo.",
  sceneElements: { water: "Superficie del agua", low_grass: "Hierba baja", trees_shrubs: "Árboles y arbustos", bare_ground: "Suelo", built_surface: "Pavimento y estructuras", soil: "Tierra", plant: "Plantas", rock: "Rocas y piedras", artificial: "Objetos construidos", urban: "Viviendas y edificios", coast: "Costa", wetland: "Humedal" },
  previousChange: "Cambios desde el registro anterior", comparedWith: "Comparado con el registro del {name}", approximateLocation: "Se muestra una ubicación aproximada", exactLocationPrivate: "La ubicación exacta es privada", environmentFields: { contact_surface: "Suelo o superficie", surrounding_cover: "Entorno", environment_condition: "Condiciones", human_change: "Influencia humana" },
  environmentValues: {
    grassland_urban_edge: "borde entre pastizal y ciudad", urban: "zona urbana", woodland: "bosque", water_edge: "orilla del agua", wetland: "humedal", coast: "costa",
    soil_gravel_litter: "tierra, grava y hojarasca", soil: "tierra", plant: "planta", water: "agua", rock: "roca o piedra", artificial: "superficie construida",
    low_grass: "hierba baja", trees_shrubs: "árboles y arbustos", bare_ground: "suelo desnudo", snow: "nieve", built_surface: "pavimento o estructuras",
    open_dry: "abierto y bastante seco", sunny: "soleado", shaded: "con sombra", wet: "húmedo", flowing: "agua corriente", windy: "con viento",
    trampling_mowing: "pisoteo o siega", mowing: "siega", trampling: "pisoteo", planting: "plantación o mantenimiento", construction: "obras", release: "liberación", none_visible: "sin cambios evidentes"
  },
  environmentHeadlines: { grassland_urban_edge: "Límite entre pastizal y ciudad", urban: "Zona urbana", woodland: "Bosque", water_edge: "Junto al agua", wetland: "Humedal", coast: "Costa" },
  note: "Nota de la foto", manage: "Añadir información al registro", manageLead: "Añade seres vivos, entorno, notas u organiza el contenido.", addSubject: "Añadir algo visible", subjectName: "Nombre breve", subjectNameExample: "Ejemplo: larva sobre la hoja", subjectType: "Tipo", context: "Contexto", add: "Añadir",
  subjectTypes: { unknown_subject: "Algo visible", organism: "Ser vivo", group: "Grupo", trace: "Rastro", sound: "Sonido", pet: "Mascota" }, contexts: { unknown: "Sin definir", wild: "Silvestre", pet: "Mascota", captive: "En cautividad", cultivated: "Cultivado" },
  separateSubject: "Separar como otro sujeto", separateName: "Nombre del nuevo sujeto", separate: "Separar", notVisible: "Este sujeto no aparece", restore: "Restaurar este sujeto", combineWith: "Combinar con", combine: "Combinar sujetos",
  assignMedia: "Asignar contenido a los sujetos", assignMediaLead: "Organiza la relación de las fotos, vídeos y sonidos con cada sujeto.", assign: "Asignar", receiveProposals: "Permitir propuestas de nombre", pauseProposals: "Pausar propuestas de nombre", visibilitySettings: "Visibilidad", visibilityLead: "Los registros públicos aparecen con una ubicación aproximada.", saveVisibility: "Guardar visibilidad",
  locationBlurred: "La ubicación está difuminada", locationCustodyNote: "Las ubicaciones exactas no se publican, para proteger la fauna y la privacidad de los lugares. ZUKAN (IKIMON Inc.) guarda la información detallada de ubicación. Si la necesita para investigación, conservación o administración pública, contáctenos mediante «Informe / Solicitud» en la parte inferior derecha de esta página. Consideraremos el impacto sobre la especie y responderemos si se puede compartir y en qué medida.", foundTitle: "Lo encontrado", statusConfirmed: "Confirmado", statusProposed: "Sin confirmar", statusAiRead: "Candidato de IA · sin confirmar", statusUnknown: "Nombre desconocido", fixName: "Corregir el nombre", editReading: "Corregir nombre y entorno", suggestReading: "Proponer nombre o entorno", recordSettings: "Ajustes del registro", loginCta: "Iniciar sesión", loginCtaNote: "Inicia sesión para proponer nombres o crear tus propios registros", photoCounter: "Foto {n} / {total}", photoCountSuffix: "{total} fotos", pendingPhotos: "{n} foto(s) aún por enviar. Se guardan en este dispositivo.", photoOrientation: "Orientación de la foto", previousPhoto: "Foto anterior", nextPhoto: "Foto siguiente", linkSpecies: "Página de {name}", linkRegion: "Vida silvestre en {area}", linkPlace: "{place}", linksLabel: "Páginas relacionadas", rotatePhotoRight: "Girar a la derecha", rotatePhotoLeft: "Girar a la izquierda", replacePhoto: "Cambiar la foto", replacePhotoNote: "Al cambiarla, la foto anterior no se puede recuperar.", replacingPhoto: "Cambiando…", recordOfDate: "Registro del {d}/{m}", recordUntitled: "Registro nuevo", readingDetails: "Detalles del nombre y del entorno",
  captureInfo: "Información de captura", captureInfoAudio: "Información de grabación", capturedAt: "Fecha y hora", capturedAtAudio: "Grabado el", place: "Lugar", scope: "Visibilidad", mediaCount: "Contenido", photo: "Foto", video: "Vídeo", audio: "Audio", related: "Registros relacionados", relatedRecord: "Registro natural cercano", protectedLocation: "La ubicación está protegida según el alcance de publicación", photoWithheldSpecies: "Las fotos no se muestran para proteger a la especie.", audioWithheldSpecies: "El audio no se muestra para proteger a la especie.", hiddenSpeciesLabel: "(Nombre de la especie oculto)", recordClosing: "Eso es todo para este registro", signupBandText: "Se necesita una cuenta para guardar registros", signupBandLink: "Crear una cuenta"
};

const ptBr: ObservationFirstRecordDetailCopy = {
  ...en,
  publicationEligible: "Os direitos permitem compartilhar (inclusão no destino não confirmada)",
  publicationConfigured: "Destino configurado (inclusão deste registro não confirmada)",
  publicationPolicyVersion: "Versão da política",
  back: "Voltar", menu: "Menu", records: "Registros", home: "Início", language: "Idioma", media: "Fotos, vídeo e som", enlargePhoto: "Ver foto ampliada", zoomActual: "Tamanho real", zoomFit: "Ajustar à tela", closeZoom: "Fechar", openVideo: "Abrir vídeo", openAudio: "Abrir áudio", mediaNavigation: "Trocar mídia",
  natureRecord: "Registro da natureza", publicLocation: "Local seguro", visibility: { public: "Público", limited: "Limitado", private: "Privado" }, aiFeedbackTitle: "Sobre este registro", aboutRecord: "Sobre este registro", aiGeneratedNote: "Gerado por IA", aiGeneratedTitleAndNote: "Título e nota gerados por IA", aiGeneratedExplanationNote: "Explicação gerada por IA", aiGeneratedEnvironmentNote: "Condições do local lidas por IA", editTitle: "Editar título", saveTitle: "Salvar", cancelTitle: "Cancelar", resetTitle: "Restaurar título automático", roleRecorderConfirmed: "Confirmado por quem registrou", roleOtherConfirmed: "Confirmado por outra pessoa", roleOtherPerson: "Outra pessoa", roleOtherPeopleCount: "{count} outras pessoas", aiNextPhotoTitle: "Uma foto que pode ajudar", edit: "Edição detalhada", share: "Compartilhar", updatedNotice: "Alterações salvas.",
  found: "Encontrado neste registro", aiFound: "Candidatos", aiSectionLabel: "Avaliação da IA", learning: "O que podemos saber", aiCandidate: "Candidato", communityProposalAvailable: "Há sugestões de nome", awaitingSubjectName: "Nome pendente", candidateTemplate: "Pode ser {name}", openDetails: "Ver detalhes", openAll: "Ver tudo", recordName: "Nome deste registro", photoCandidate: "Candidato a partir da foto",
  distinguishingPoints: "O que observar", whyMore: "Ver mais", whyLess: "Ver menos", whyDistinguishing: "O que a distingue", whyStoppedAtRank: "Por que para aqui", shootingAdvice: "Uma foto que pode ajudar", compareCandidates: "Comparar candidatos parecidos", compareCandidatesLead: "As pistas visíveis aparecem junto do que ainda precisa ser confirmado.", candidateEvidence: "Pista", candidateUncertainty: "Ainda não visível", likelyHigh: "Provável", likelyMid: "Possível", likelyLow: "Pouco provável", similarPhotosHidden: "{count} fotos parecidas são representadas por uma imagem. Os originais não foram excluídos.", proposals: "Sugestões de nome", proposeName: "Sugerir um nome", proposedName: "Nome", proposalNote: "Motivo ou observação", saveProposal: "Salvar sugestão", loginToPropose: "Entre para sugerir um nome", acceptName: "Usar este nome",
  placeSummary: "Como é este lugar", photoInference: "Possibilidades observadas na foto", sceneFound: "Encontrado nesta foto", sceneFoundVideo: "Encontrado neste vídeo", placeTypeField: "Tipo de local", notDetected: "Esta foto registra o local e o seu entorno.", notAssessable: "Esta foto sozinha não permitiu avaliar se havia um ser vivo.",
  sceneElements: { water: "Superfície da água", low_grass: "Grama baixa", trees_shrubs: "Árvores e arbustos", bare_ground: "Solo", built_surface: "Pavimento e estruturas", soil: "Terra", plant: "Plantas", rock: "Rochas e pedras", artificial: "Objetos construídos", urban: "Casas e edifícios", coast: "Costa", wetland: "Área úmida" },
  previousChange: "Mudanças desde o registro anterior", comparedWith: "Comparado com o registro de {name}", approximateLocation: "Local aproximado exibido", exactLocationPrivate: "O local exato é privado", environmentFields: { contact_surface: "Solo ou superfície", surrounding_cover: "Entorno", environment_condition: "Condições", human_change: "Influência humana" },
  environmentValues: {
    grassland_urban_edge: "borda entre gramado e cidade", urban: "área urbana", woodland: "mata", water_edge: "beira d'água", wetland: "área úmida", coast: "costa",
    soil_gravel_litter: "solo, cascalho e folhas secas", soil: "solo", plant: "planta", water: "água", rock: "rocha ou pedra", artificial: "superfície construída",
    low_grass: "grama baixa", trees_shrubs: "árvores e arbustos", bare_ground: "solo exposto", snow: "neve", built_surface: "pavimento ou estruturas",
    open_dry: "aberto e relativamente seco", sunny: "ensolarado", shaded: "sombreado", wet: "úmido", flowing: "água corrente", windy: "com vento",
    trampling_mowing: "pisoteio ou corte", mowing: "corte de grama", trampling: "pisoteio", planting: "plantio ou manejo", construction: "obras", release: "soltura", none_visible: "sem mudança evidente"
  },
  environmentHeadlines: { grassland_urban_edge: "Borda entre gramado e cidade", urban: "Área urbana", woodland: "Mata", water_edge: "Perto da água", wetland: "Área úmida", coast: "Costa" },
  note: "Nota da foto", manage: "Adicionar informações ao registro", manageLead: "Adicione seres vivos, ambiente, observações ou organize as mídias.", addSubject: "Adicionar algo visível", subjectName: "Nome curto", subjectNameExample: "Exemplo: larva sobre a folha", subjectType: "Tipo", context: "Contexto", add: "Adicionar",
  subjectTypes: { unknown_subject: "Algo visível", organism: "Ser vivo", group: "Grupo", trace: "Vestígio", sound: "Som", pet: "Animal de estimação" }, contexts: { unknown: "Não definido", wild: "Silvestre", pet: "Animal de estimação", captive: "Em cativeiro", cultivated: "Cultivado" },
  separateSubject: "Separar como outro sujeito", separateName: "Nome do novo sujeito", separate: "Separar", notVisible: "Este sujeito não aparece", restore: "Restaurar este sujeito", combineWith: "Combinar com", combine: "Combinar sujeitos",
  assignMedia: "Atribuir mídia aos sujeitos", assignMediaLead: "Organize como fotos, vídeos e sons apoiam cada sujeito.", assign: "Atribuir", receiveProposals: "Permitir sugestões de nome", pauseProposals: "Pausar sugestões de nome", visibilitySettings: "Visibilidade", visibilityLead: "Registros públicos aparecem com localização aproximada.", saveVisibility: "Salvar visibilidade",
  locationBlurred: "A localização está desfocada", locationCustodyNote: "As localizações exatas não são publicadas, para proteger a vida selvagem e a privacidade dos lugares. A ZUKAN (IKIMON Inc.) guarda as informações detalhadas de localização. Se precisar delas para pesquisa, conservação ou administração pública, fale conosco por «Relato / Solicitação» no canto inferior direito desta página. Consideraremos o impacto sobre a espécie e responderemos se é possível compartilhar e em que medida.", foundTitle: "O que foi encontrado", statusConfirmed: "Confirmado", statusProposed: "Não confirmado", statusAiRead: "Candidato de IA · não confirmado", statusUnknown: "Nome desconhecido", fixName: "Corrigir o nome", editReading: "Corrigir nome e ambiente", suggestReading: "Sugerir nome ou ambiente", recordSettings: "Configurações do registro", loginCta: "Entrar", loginCtaNote: "Entre para sugerir nomes ou criar seus próprios registros", photoCounter: "Foto {n} / {total}", photoCountSuffix: "{total} fotos", pendingPhotos: "{n} foto(s) ainda por enviar. Estão guardadas neste aparelho.", photoOrientation: "Orientação da foto", previousPhoto: "Foto anterior", nextPhoto: "Próxima foto", linkSpecies: "Página de {name}", linkRegion: "Vida selvagem em {area}", linkPlace: "{place}", linksLabel: "Páginas relacionadas", rotatePhotoRight: "Girar para a direita", rotatePhotoLeft: "Girar para a esquerda", replacePhoto: "Trocar a foto", replacePhotoNote: "Ao trocar, a foto anterior não pode ser recuperada.", replacingPhoto: "Trocando…", recordOfDate: "Registro de {d}/{m}", recordUntitled: "Novo registro", readingDetails: "Detalhes do nome e do ambiente",
  captureInfo: "Informações da captura", captureInfoAudio: "Informações da gravação", capturedAt: "Data e hora", capturedAtAudio: "Gravado em", place: "Local", scope: "Visibilidade", mediaCount: "Mídia", photo: "Foto", video: "Vídeo", audio: "Áudio", related: "Registros relacionados", relatedRecord: "Registro natural próximo", protectedLocation: "A localização está protegida de acordo com o nível de compartilhamento", photoWithheldSpecies: "As fotos não são exibidas para proteger a espécie.", audioWithheldSpecies: "O áudio não é exibido para proteger a espécie.", hiddenSpeciesLabel: "(Nome da espécie oculto)", recordClosing: "Isso é tudo para este registro", signupBandText: "É necessária uma conta para salvar registros", signupBandLink: "Criar uma conta"
};

const copies: Record<ObservationRecordLang, ObservationFirstRecordDetailCopy> = { ja, en, es, "pt-br": ptBr };

export function observationFirstRecordDetailCopy(lang: ObservationRecordLang): ObservationFirstRecordDetailCopy {
  return copies[lang];
}
