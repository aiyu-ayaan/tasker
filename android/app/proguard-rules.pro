-keepattributes *Annotation*, InnerClasses, Signature, EnclosingMethod
# The Rust core finds these by name.
-keep class com.aiyu.tasker.engine.live.YNative { *; }
# Equations: the native library finds its methods by name.
-keep class io.ratex.RaTeXEngine { native <methods>; }
