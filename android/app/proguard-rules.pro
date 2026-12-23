-keepattributes *Annotation*, InnerClasses, Signature, EnclosingMethod
# The Rust core finds these by name.
-keep class com.aiyu.tasker.engine.live.YNative { *; }
# Equations: the TeX commands are found by name.
-keep class org.scilab.forge.jlatexmath.** { *; }
