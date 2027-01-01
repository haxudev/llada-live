Add-Type -AssemblyName System.Speech
$voice = New-Object System.Speech.Synthesis.SpeechSynthesizer
$voice.SelectVoice('Microsoft Huihui Desktop')
$fmt = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(16000,[System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen,[System.Speech.AudioFormat.AudioChannel]::Mono)
$prompts = @('帮我查一下明天上海的天气。','帮我查一下二零二七年十二月三十一日央视跨年晚会的节目单。','不对，我说的是二零二六年，不是二零二七年。','嘉宾是陈艺，艺术的艺，不是陈奕迅。','帮我写一封邮件，只要草稿，不要发送。','把预算从三千元改成三百元。')
$prompts += '二零二七年不是羊年吗？'
$items = foreach ($text in $prompts) {
  $m = New-Object IO.MemoryStream
  $voice.SetOutputToAudioStream($m,$fmt)
  $voice.Speak($text)
  $voice.SetOutputToNull()
  @{text=$text;pcm=[Convert]::ToBase64String($m.ToArray())}
  $m.Dispose()
}
$voice.Dispose()
$items | ConvertTo-Json -Compress | Set-Content -Encoding utf8 .runtime/asr-lab.json
