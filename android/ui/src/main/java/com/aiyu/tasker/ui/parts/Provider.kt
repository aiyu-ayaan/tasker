package com.aiyu.tasker.ui.parts

import androidx.compose.material3.Icon
import androidx.compose.material3.LocalContentColor
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.painterResource
import com.aiyu.tasker.ui.R

/** Where one can have an account to sign in with. The names are names, not words to translate. */
enum class Provider(val id: String, val label: String, val icon: Int) {
    Google("google", "Google", R.drawable.ic_google),
    GitHub("github", "GitHub", R.drawable.ic_github),
    Microsoft("microsoft", "Microsoft", R.drawable.ic_microsoft);

    /** The mark of GitHub has one colour and takes that of the text. */
    @Composable fun Mark(modifier: Modifier = Modifier) = Icon(painterResource(icon), null, modifier, if (this == GitHub) LocalContentColor.current else Color.Unspecified)
}
