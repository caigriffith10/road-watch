# Adds the Live Activity pieces to the Capacitor iOS project: the plugin + shared attributes in the App target,
# and a RoadWatchWidget extension (Dynamic Island / Lock Screen UI) embedded in the app.
# Run from the repo root on macOS (CI does this; locally: `gem install xcodeproj && ruby scripts/add-live-activity.rb`).
# Safe to run twice.
require 'xcodeproj'

project = Xcodeproj::Project.open('ios/App/App.xcodeproj')
app = project.targets.find { |t| t.name == 'App' } or abort('App target not found')
if project.targets.any? { |t| t.name == 'RoadWatchWidget' }
  puts 'RoadWatchWidget already present'
  exit 0
end

app_group = project.main_group['App'] or abort('App group not found')
refs = {}
%w[RoadWatchAttributes.swift LiveActivityPlugin.swift MainViewController.swift RadarIntents.swift DismissAlertIntent.swift].each do |f|
  refs[f] = app_group.new_file(f)
end
app.add_file_references(refs.values)

ext = project.new_target(:app_extension, 'RoadWatchWidget', :ios, '16.2')
group = project.main_group.new_group('RoadWatchWidget', 'RoadWatchWidget')
widget_src = group.new_file('RoadWatchWidget.swift')
group.new_file('Info.plist')
ext.add_file_references([widget_src, refs['RoadWatchAttributes.swift'], refs['DismissAlertIntent.swift']])   # attributes are shared with the app

app_settings = app.build_configurations.first.build_settings
ext.build_configurations.each do |c|
  s = c.build_settings
  s['PRODUCT_BUNDLE_IDENTIFIER'] = 'com.roadwatch.app.widget'
  s['PRODUCT_NAME'] = '$(TARGET_NAME)'
  s['INFOPLIST_FILE'] = 'RoadWatchWidget/Info.plist'
  s['GENERATE_INFOPLIST_FILE'] = 'NO'
  s['SWIFT_VERSION'] = '5.0'
  s['IPHONEOS_DEPLOYMENT_TARGET'] = '16.2'
  s['TARGETED_DEVICE_FAMILY'] = '1'
  s['SKIP_INSTALL'] = 'YES'
  s['MARKETING_VERSION'] = app_settings['MARKETING_VERSION'] || '1.0'
  s['CURRENT_PROJECT_VERSION'] = app_settings['CURRENT_PROJECT_VERSION'] || '1'
  s['LD_RUNPATH_SEARCH_PATHS'] = ['$(inherited)', '@executable_path/Frameworks', '@executable_path/../../Frameworks']
end

app.add_dependency(ext)
embed = app.new_copy_files_build_phase('Embed Foundation Extensions')
embed.symbol_dst_subfolder_spec = :plug_ins
build_file = embed.add_file_reference(ext.product_reference, true)
build_file.settings = { 'ATTRIBUTES' => ['RemoveHeadersOnCopy'] }

project.save
puts 'Added Live Activity plugin + RoadWatchWidget extension'
